// 議事録の要約を作る。頼み方と読み取りは ./summary-format.ts（Pleiad の core/notetaker/summary.mjs から移植）、
// 呼ぶ先は Albireo の接続先（軽い仕事の並び。src/main/agents の oneShot）。文字起こしは接続先の AI に送られる。
// 長い会議（文字起こしが 1 回に載せる大きさを超える）は、時刻の順に分けて部分ごとに要約し、最後に 1 つにまとめる。
import { NOTES_SUMMARY_TIMEOUT_MS } from '@shared/execution-limits';
import { transcriptChars, type Note, type NoteSummary, type NoteSummaryError } from '@shared/notes';
import { oneShot } from '../agents';
import { AgentError } from '../agents/turn';
import { MIN_SUMMARY_MS } from './record';
import { concatSummaries, mergeRequest, parseSummary, SUMMARY_CHUNK_CHARS, summaryRequest } from './summary-format';

export class SummaryFail extends Error {
  constructor(readonly reason: NoteSummaryError) { super(reason); }
}

/** 要約を作れるか（作れなければ理由） */
export function summaryBlocker(note: Note): NoteSummaryError | null {
  if (note.durationMs < MIN_SUMMARY_MS) return 'short';
  if (!note.rows.some(r => r.text.trim())) return 'empty';
  return null;
}

/**
 * 録音を止めたときに要約をどうするか。run＝自動で作る、skipped-long＝文字起こしが長い（SUMMARY_CHUNK_CHARS を超える）ので
 * 自動では呼ばず、人が「要約を作る」を押すのを待つ（分けて何度も呼ぶので、思わぬ課金を避ける）、none＝作らない（設定で切っている・作れない）
 */
export function autoSummaryPlan(note: Note, enabled: boolean): 'run' | 'skipped-long' | 'none' {
  if (!enabled || !note.rows.length || summaryBlocker(note)) return 'none';
  return transcriptChars(note) > SUMMARY_CHUNK_CHARS ? 'skipped-long' : 'run';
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
