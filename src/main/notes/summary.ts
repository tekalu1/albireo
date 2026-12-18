// 議事録の要約を作る。頼み方と読み取りは ./summary-format.ts（Pleiad の core/notetaker/summary.mjs から移植）、
// 呼ぶ先は Albireo の接続先（軽い仕事の並び。src/main/agents の oneShot）。文字起こしは接続先の AI に送られる。
// 長い会議（文字起こしが 1 回に載せる大きさを超える）は、時刻の順に分けて部分ごとに要約し、最後に 1 つにまとめる。
import { NOTES_SUMMARY_TIMEOUT_MS } from '@shared/execution-limits';
import type { Note, NoteSummary, NoteSummaryError } from '@shared/notes';
import { oneShot } from '../agents';
import { AgentError } from '../agents/turn';
import { concatSummaries, mergeRequest, parseSummary, SUMMARY_CHUNK_CHARS, summaryRequest } from './summary-format';

export class SummaryFail extends Error {
  constructor(readonly reason: NoteSummaryError) { super(reason); }
}

/**
 * 要約を作れるか（作れなければ理由）。文字の入った行が 1 つも無い（空の録音）ときだけ断る。
 * 会議の長さや文字数では断らない（短ければ AI が短くまとめ、長ければ分けて要約する）
 */
export function summaryBlocker(note: Note): NoteSummaryError | null {
  return note.rows.some(r => r.text.trim()) ? null : 'empty';
}

/** 録音を止めたときに自動で要約するか（設定で切っていなければ、文字の入った行が 1 つでもあれば作る。長い会議は分けて要約する） */
export function autoSummaryPlan(note: Note, enabled: boolean): 'run' | 'none' {
  return enabled && !summaryBlocker(note) ? 'run' : 'none';
}

type Call = (system: string, text: string, signal: AbortSignal) => Promise<string>;

/** 1 回呼ぶ（呼ぶごとに NOTES_SUMMARY_TIMEOUT_MS まで待つ） */
async function ask(call: Call, system: string, text: string, signal?: AbortSignal): Promise<string> {
  const deadline = AbortSignal.timeout(NOTES_SUMMARY_TIMEOUT_MS);
  try { return await call(system, text, signal ? AbortSignal.any([signal, deadline]) : deadline); }
  catch (error) {
    if (error instanceof AgentError && (error.reason === 'model' || error.reason === 'noKey')) throw new SummaryFail('noAgent');
    throw new SummaryFail('failed');
  }
}

export async function summarize(note: Note, signal?: AbortSignal, call: Call = oneShot, options?: Parameters<typeof summaryRequest>[1]): Promise<NoteSummary> {
  const blocker = summaryBlocker(note);
  if (blocker) throw new SummaryFail(blocker);
  const { system, parts, refs } = summaryRequest(note, options);
  // 部分ごとに要約する（順に。同時に呼ぶと接続先の速さの上限に当たりやすい）
  const partials: NoteSummary[] = [];
  for (const part of parts) {
    if (signal?.aborted) throw new SummaryFail('failed');
    const summary = parseSummary(await ask(call, system, part, signal), refs);
    if (!summary) throw new SummaryFail('failed');
    partials.push(summary);
  }
  if (partials.length === 1) return partials[0];
  // 部分をまとめる。まとめが返らない・形が違うときは、部分を順に並べたもので代える（部分の要約は済んでいるので捨てない）
  const merge = mergeRequest(note, partials, refs);
  let raw: string | null = null;
  try { raw = await ask(call, merge.system, merge.text, signal); }
  catch (error) { if (signal?.aborted) throw error; }
  return (raw && parseSummary(raw, refs)) || concatSummaries(partials);
}
