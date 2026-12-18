// 議事録の無音の見張り（純粋な部品）。録音の長さには上限を置かず、声が届かない時間だけを見る。
// - 無音が NOTES_SILENCE_WARN_MS（15 分）続いたら知らせ、そのあと NOTES_SILENCE_WARN_EVERY_MS（5 分）ごとに知らせ直す（15・20・25 分）
// - NOTES_SILENCE_STOP_MS（30 分）続いたら止める（そこまでのノートはふつうに保存する）
// - 声が届けば（または人が「続ける」と答えれば）数え直す
import { NOTES_SILENCE_STOP_MS } from '@shared/execution-limits';

/** 最初に知らせるまでの無音 */
export const NOTES_SILENCE_WARN_MS = 15 * 60_000;
/** 知らせ直す間隔 */
export const NOTES_SILENCE_WARN_EVERY_MS = 5 * 60_000;

export type SilenceStep = { kind: 'none' } | { kind: 'warn'; step: number; minutes: number } | { kind: 'stop'; minutes: number };

/**
 * 無音の長さから、いまの段（0 は知らせない、1 は 15 分、2 は 20 分 …）を出す。
 * last はこれまでに知らせた段。新しい段に入ったときだけ warn を返す（同じ段では 1 回だけ知らせる）
 */
export function silenceStep(silentMs: number, last: number): SilenceStep {
  if (silentMs >= NOTES_SILENCE_STOP_MS) return { kind: 'stop', minutes: Math.floor(NOTES_SILENCE_STOP_MS / 60_000) };
  if (silentMs < NOTES_SILENCE_WARN_MS) return { kind: 'none' };
  const step = 1 + Math.floor((silentMs - NOTES_SILENCE_WARN_MS) / NOTES_SILENCE_WARN_EVERY_MS);
  if (step <= last) return { kind: 'none' };
  return { kind: 'warn', step, minutes: Math.floor((NOTES_SILENCE_WARN_MS + (step - 1) * NOTES_SILENCE_WARN_EVERY_MS) / 60_000) };
}
