import { expect, it } from 'vitest';
import { countdownOf } from '../../../src/main/voice/listening';

const view = (o: Partial<Parameters<typeof countdownOf>[0]> = {}) =>
  ({ active: true, voicing: false, text: '明日の予定を教えて', fraction: 0.25, waiting: false, ...o });

it('話し終えて待つ間は、残りの割合（1 - fraction）を百分の一に丸めて返す', () => {
  expect(countdownOf(view())).toBe(0.75);
  expect(countdownOf(view({ fraction: 1 / 3 }))).toBe(0.67);
});

it('待ち時間が過ぎて確定の文字を待つ間は 1', () => {
  expect(countdownOf(view({ waiting: true, fraction: 1 }))).toBe(1);
});

it('話している・頼みが無い・空白だけ・言いよどみだけのときは null', () => {
  expect(countdownOf(view({ voicing: true }))).toBeNull();
  expect(countdownOf(view({ active: false }))).toBeNull();
  expect(countdownOf(view({ text: '  ' }))).toBeNull();
  expect(countdownOf(view({ text: 'えーと' }))).toBeNull();
});

it('割合が範囲の外でも 0〜1 に収める', () => {
  expect(countdownOf(view({ fraction: 1.4 }))).toBe(0);
  expect(countdownOf(view({ fraction: -0.2 }))).toBe(1);
});
