// 会話を離れた後の自動の圧縮（Pleiad の core/server.mjs の放置の圧縮。予約は src/pleiad/core/compaction-scheduler.mjs の写し）。
//
// - 回がふつうに終わり、結んだ AI の会話（native.ts）の大きさが COMPACTION_MIN_TOKENS 以上なら、離れてから待って圧縮する。
//   待ちは Pleiad の core/backends/agents.mjs の idleCompaction と同じ（Claude Code 50 分・Pleiad Agent 25 分）。
//   Pleiad は Pleiad Agent の放置の圧縮を既定で切っているが、Albireo は Pleiad Agent の会話を回をまたいで続けるので入れる
//   （Pleiad Agent の自動圧縮 autoCompact は、画面の写しの base64 で見積もりが膨らむので使わない。大きさは接続先が返した数で決める）。
// - 大きさは見積もりでなく、接続先が返した直前の要求の入力のトークン数（Turn の onContext。Native.tokens に残す）。
// - Claude Code は続けた会話に /compact を送る（Pleiad が圧縮のターンに '/compact' を送るのと同じ）。
//   Pleiad Agent は残した会話の中身を session.compact（llm-summary）で詰め直す（Pleiad の stdio の 'compact' と同じ）。
// - 新しい回が始まったら予約を取り消し、走っている圧縮は終わるまで待ってから回を始める（Pleiad の圧縮のターンの後に送信が続くのと同じ）。
//   人が止めたら、待っている回は待たずに終え、走っている圧縮も止める（Pleiad の停止は、圧縮のターンも ac.abort で止める）。
//   止めた圧縮は会話を書き替えない（Pleiad Agent は compacted のときだけ残す。Claude Code は CLI を止めるだけで、記録は圧縮の前のまま）。
// - 予約はメモリにだけ置く。Albireo を閉じたら消える（Pleiad は保存して戻すが、遅れすぎた予約は COMPACTION_GRACE_MS で走らせない）。
import type { AgentProfile } from '@shared/agent';
import { COMPACTION_MIN_TOKENS, IDLE_COMPACTION_AGENT_MS, IDLE_COMPACTION_CLAUDE_MS } from '@shared/execution-limits';
import { createCompactionScheduler } from '../../pleiad/core/compaction-scheduler.mjs';
import { connect } from './connections';
import { readNative, saveNative } from './native';

/** Albireo の会話は 1 本（thread.jsonl）。予約の id はこの 1 つ */
const THREAD = 'thread';

/** 離れてから圧縮するまでの待ち。圧縮しない接続先（Codex などの CLI）は null */
export function idleDelay(kind: AgentProfile['kind']): number | null {
  if (kind === 'claude-code') return IDLE_COMPACTION_CLAUDE_MS;
  if (kind === 'openai-compatible') return IDLE_COMPACTION_AGENT_MS;
  return null;
}

interface Job { agent: AgentProfile; system: string }
/** 予約した圧縮に使う接続先と、Claude Code に送る system（その会話の回と同じもの） */
let job: Job | undefined;
/** 走っている圧縮。止めるための controller を持つ（Pleiad の圧縮のターンの turn.ac） */
let running: { done: Promise<void>; controller: AbortController } | undefined;
let busy = () => false;

/** 回が走っているか（走っていれば予約が来ても圧縮しない。index.ts が渡す） */
export function setCompactionBusy(fn: () => boolean): void { busy = fn; }

const scheduler = createCompactionScheduler({
  canRun: async (_id: string, nativeId: string) => {
    const native = readNative();
    return !busy() && !running && !!job && native?.id === nativeId && native.agent === job.agent.id
      && (native.tokens ?? 0) >= COMPACTION_MIN_TOKENS;
  },
  compact: async (_id: string, nativeId: string) => {
    if (!job) return;
    const controller = new AbortController();
    const done = run(job, nativeId, controller.signal)
      .catch(error => { if (!controller.signal.aborted) console.warn('[agent] compaction failed', String((error as Error)?.message ?? error)); })
      .finally(() => { if (running?.controller === controller) running = undefined; });
    running = { done, controller };
    await done;
  },
});

async function run({ agent, system }: Job, nativeId: string, signal: AbortSignal): Promise<void> {
  const { profile, key } = await connect(agent, signal);
  if (profile.kind === 'openai-compatible') {
    const { compactPleiad } = await import('./pleiad');
    await compactPleiad({ profile, key, signal }, nativeId);
  } else {
    const { runClaude, transcriptExists } = await import('./claude');
    // 記録が無ければ続けられない（次の回は新しく始めて引き継ぐ）。新しい会話に /compact を送らない
    if (!transcriptExists(nativeId, profile)) return;
    await runClaude({
      profile, key, system, images: [], tools: [], signal, compact: true,
      prompt: '/compact', resume: { id: nativeId, prompt: '/compact', images: [] },
      onSession(id) { if (id === null) saveNative(null); },
      delta() {},
      runTool: async () => ({ parts: [] }),
    });
  }
  // 止めた圧縮は大きさを残す（次の回の終わりにまた予約する）
  signal.throwIfAborted();
  // 圧縮した後の大きさは次の回で分かる。それまでは予約し直さない
  const native = readNative();
  if (native?.id === nativeId) saveNative({ agent: native.agent, id: native.id, through: native.through });
}

/**
 * 回の始め。予約を取り消し、走っている圧縮があれば終わるまで待つ。回の signal が止まったら待たずに戻る（止めた理由は呼ぶ側が見る）。
 * 返す版は、回の終わりの予約（scheduleCompaction）に渡す（回の間に別の回が始まって取り消されたら、予約しない。Pleiad の compactionRevision）
 */
export async function beforeTurn(signal: AbortSignal): Promise<number> {
  scheduler.cancel(THREAD);
  const revision = scheduler.revision(THREAD);
  const now = running;
  if (now && !signal.aborted) {
    let leave!: () => void;
    const stopped = new Promise<void>(resolve => { leave = resolve; });
    signal.addEventListener('abort', leave, { once: true });
    try { await Promise.race([now.done, stopped]); } finally { signal.removeEventListener('abort', leave); }
  }
  return revision;
}

/** 人が止めた。走っている圧縮を止める（Pleiad の停止が、圧縮のターンも含めて走っているターンを止めるのと同じ） */
export function stopCompaction(): void {
  running?.controller.abort();
}

/** 回がふつうに終わった。結んだ会話が大きければ、離れた後の圧縮を予約する */
export function scheduleCompaction(revision: number, agent: AgentProfile, system: string): void {
  const native = readNative();
  const delay = idleDelay(agent.kind);
  if (delay === null || !native || native.agent !== agent.id || (native.tokens ?? 0) < COMPACTION_MIN_TOKENS) return;
  job = { agent, system };
  scheduler.schedule(THREAD, native.id, delay, revision);
}
