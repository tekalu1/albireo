// 議事録の無音の見張り（src/main/notes/silence.ts）。録音の長さの上限は無く、無音が 15 分で知らせ、5 分ごとに知らせ直し、30 分で止める
import { describe, expect, it } from 'vitest';
import { LEDGER } from '../../../src/shared/execution-limits';
import { silenceStep } from '../../../src/main/notes/silence';

const MIN = 60_000;

describe('無音の見張り', () => {
  it('15 分までは知らせず、15・20・25 分で 1 回ずつ知らせ、30 分で止める', () => {
    expect(silenceStep(14 * MIN, 0)).toEqual({ kind: 'none' });
    expect(silenceStep(15 * MIN, 0)).toEqual({ kind: 'warn', step: 1, minutes: 15 });
    // 同じ段では知らせ直さない
    expect(silenceStep(17 * MIN, 1)).toEqual({ kind: 'none' });
    expect(silenceStep(20 * MIN, 1)).toEqual({ kind: 'warn', step: 2, minutes: 20 });
    expect(silenceStep(25 * MIN + 1, 2)).toEqual({ kind: 'warn', step: 3, minutes: 25 });
    expect(silenceStep(29 * MIN, 3)).toEqual({ kind: 'none' });
    expect(silenceStep(30 * MIN, 3)).toEqual({ kind: 'stop', minutes: 30 });
  });

  it('知らせの段を飛ばして見たとき（PC が眠っていた後など）は、いまの段を 1 回だけ知らせる', () => {
    expect(silenceStep(22 * MIN, 0)).toEqual({ kind: 'warn', step: 2, minutes: 20 });
  });

  it('録音の長さの上限（1 回 180 分・1 日 360 分）は台帳に無い', () => {
    expect(LEDGER.NOTES_SESSION_MS).toBeUndefined();
    expect(LEDGER.NOTES_DAILY_MS).toBeUndefined();
    expect(LEDGER.NOTES_SILENCE_STOP_MS.value).toBe(30 * MIN);
  });
});
