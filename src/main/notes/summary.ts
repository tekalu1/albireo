// 議事録の要約を作る。頼み方と読み取りは ./summary-format.ts（Pleiad の core/notetaker/summary.mjs から移植）、
// 呼ぶ先は Albireo の接続先（軽い仕事の並び。src/main/agents の oneShot）。文字起こしは接続先の AI に送られる。
import { NOTES_SUMMARY_TIMEOUT_MS } from '@shared/execution-limits';
import type { Note, NoteSummary, NoteSummaryError } from '@shared/notes';
import { oneShot } from '../agents';
import { AgentError } from '../agents/turn';
import { MIN_SUMMARY_MS } from './record';
import { parseSummary, summaryRequest } from './summary-format';

export class SummaryFail extends Error {
  constructor(readonly reason: NoteSummaryError) { super(reason); }
}

/** 要約を作れるか（作れなければ理由） */
export function summaryBlocker(note: Note): NoteSummaryError | null {
  if (note.durationMs < MIN_SUMMARY_MS) return 'short';
  if (!note.rows.some(r => r.text.trim())) return 'empty';
  return null;
}

export async function summarize(note: Note, signal?: AbortSignal, call = oneShot): Promise<NoteSummary> {
  const blocker = summaryBlocker(note);
  if (blocker) throw new SummaryFail(blocker);
  const { system, text, refs } = summaryRequest(note);
  const deadline = AbortSignal.timeout(NOTES_SUMMARY_TIMEOUT_MS);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let raw: string;
  try { raw = await call(system, text, stop); }
  catch (error) {
    if (error instanceof AgentError && (error.reason === 'model' || error.reason === 'noKey')) throw new SummaryFail('noAgent');
    throw new SummaryFail('failed');
  }
  const summary = parseSummary(raw, refs);
  if (!summary) throw new SummaryFail('failed');
  return summary;
}
