// ほかのアプリを押したときの決まり（承認済み 2026-12-18 の P1）と、AI の操作中の印
import { afterEach, expect, it, vi } from 'vitest';
import { blurAction } from '../../../src/main/windows/main-blur';
import { beginAiAct, isAiActing, resetAiActing } from '../../../src/main/windows/ai-acting';

const base = { mode: 'panel' as const, pinned: false, sheetOpen: false, draft: false, aiActive: false };
afterEach(() => { resetAiActing(); vi.useRealTimers(); });

it('開いた画面のまま、ほかのアプリを押したら星へ畳む。星の形なら最前面を取り直すだけ', () => {
  expect(blurAction(base)).toBe('collapse');
  expect(blurAction({ ...base, mode: 'orb' })).toBe('raise');
  expect(blurAction({ ...base, mode: 'orb', draft: true, sheetOpen: true })).toBe('raise');
});

it('ピン留めの間・AI の操作の間は畳まずに前に残す', () => {
  expect(blurAction({ ...base, pinned: true })).toBe('raise');
  expect(blurAction({ ...base, aiActive: true })).toBe('raise');
  expect(blurAction({ ...base, pinned: true, draft: true })).toBe('raise');
});

it('設定の板が開いている・書きかけがあるときは、畳まずに後ろへ回す', () => {
  expect(blurAction({ ...base, sheetOpen: true })).toBe('behind');
  expect(blurAction({ ...base, draft: true })).toBe('behind');
});

it('AI の操作の印は、重なりを数え、終えた後も少しの間は残る。終わりを 2 回呼んでも 1 回分', () => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000_000);
  expect(isAiActing()).toBe(false);
  const a = beginAiAct();
  const b = beginAiAct();
  a();
  a();
  expect(isAiActing()).toBe(true);
  b();
  expect(isAiActing()).toBe(true); // 終えた直後
  vi.advanceTimersByTime(1499);
  expect(isAiActing()).toBe(true);
  vi.advanceTimersByTime(2);
  expect(isAiActing()).toBe(false);
});
