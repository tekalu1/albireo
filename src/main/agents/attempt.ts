import type { AgentProfile } from '@shared/agent';
import { connect } from './connections';
import { runWithContinuation } from './continuation';
import { type Turn } from './turn';

// 1 つの接続先で回を走らせる。Pleiad と同じく、最初の応答を待つ時間や回の全体の期限は置かない
// （止めるのは人の停止 signal と、接続先が返した誤りだけ。誤りなら呼び出し元が次の候補へ進む）。
export async function attempt(agent: AgentProfile, signal: AbortSignal,
  prepare: (profile: AgentProfile, signal: AbortSignal) => Omit<Turn, 'profile' | 'key' | 'signal'>) {
  const controller = new AbortController();
  const current = AbortSignal.any([signal, controller.signal]);
  // SDK が中断に応じるまで待たずに切り替える。遅れて届いた本文・操作は通さない。
  const stopped = new Promise<void>((_resolve, reject) => {
    current.addEventListener('abort', () => reject(current.reason), { once: true });
  });
  async function send() {
    const connection = await connect(agent, current);
    const { kind } = connection.profile;
    current.throwIfAborted();
    const turn = prepare(connection.profile, current);
    const run = kind === 'openai-compatible' ? (await import('./pleiad')).runPleiad :
      kind === 'codex' || kind === 'copilot' || kind === 'opencode' || kind === 'antigravity' || kind === 'devin' || kind === 'grok'
        ? (await import('./cli')).runCli : (await import('./claude')).runClaude;
    current.throwIfAborted();
    await runWithContinuation(run, {
      ...connection, ...turn, signal: current,
      delta(text) {
        current.throwIfAborted();
        if (text) turn.delta(text);
      },
      // 止めた後に届いた知らせは使わない（止めた時点で、結んだ会話は記録に残してある）
      onSession(id) {
        if (!current.aborted) turn.onSession?.(id);
      },
      onTool(id, name, phase, detail) {
        if (!current.aborted) turn.onTool?.(id, name, phase, detail);
      },
      onContext(tokens) {
        if (!current.aborted) turn.onContext?.(tokens);
      },
      async runTool(name, input) {
        current.throwIfAborted();
        const result = await turn.runTool(name, input);
        current.throwIfAborted();
        return result;
      },
    });
  }
  try {
    current.throwIfAborted();
    await Promise.race([stopped, send()]);
  } finally {
    controller.abort();
  }
}
