// ロボットの確認を人に渡す台帳（src/pleiad/core/chrome/handoff.mjs。Pleiad の核の写し。承認済み 2026-12-17 の 04-captcha）。
import { expect, test, vi } from 'vitest';
import { createChromeHandoffs, HANDOFF_REASONS } from '../../../src/pleiad/core/chrome/handoff.mjs';
import { handToUserProblems } from '../../../src/pleiad/core/browser-bridge.mjs';

/* eslint-disable @typescript-eslint/no-explicit-any */
function setup(live = true) {
  const onAsk = vi.fn(), onSettle = vi.fn();
  const h: any = (createChromeHandoffs as any)({ turnLive: () => live, onAsk, onSettle });
  return { h, onAsk, onSettle };
}

test('人に渡すのはロボットの確認だけ（reason は captcha。ログインや支払いは断る）', () => {
  expect(HANDOFF_REASONS).toEqual(['captcha']);
  expect(handToUserProblems({ reason: 'captcha', message: '確認をお願いします' })).toEqual([]);
  expect(handToUserProblems({ reason: 'login', message: 'x' })).toContain('reason');
});

test('頼んで［終わった］で戻る。呼び直し（まだ待っています）は同じ頼みで、画面に出し直さない', async () => {
  vi.useFakeTimers();
  try {
    const { h, onAsk, onSettle } = setup();
    h.ask('s', { reason: 'captcha', message: '確認をお願いします' });
    const first = h.wait('s', { sliceMs: 1000 });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(first).resolves.toMatchObject({ kind: 'waiting' });
    h.ask('s', { reason: 'captcha', message: '確認をお願いします' });
    expect(onAsk).toHaveBeenCalledTimes(1);
    const second = h.wait('s', { sliceMs: 60_000 });
    expect(h.answer('s', { url: 'https://example.com/', title: '予約' })).toBe(true);
    await expect(second).resolves.toMatchObject({ kind: 'resumed', url: 'https://example.com/', title: '予約' });
    expect(onSettle).toHaveBeenCalledWith('s', expect.objectContaining({ kind: 'resumed' }));
    // まだ通っていなかった：もう一度頼むと新しい頼みとして出す
    h.ask('s', { reason: 'captcha', message: 'まだのようです' });
    expect(onAsk).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

test('■（止める）で待ちをやめ、頼みを閉じる。呼ぶ前に［終わった］を押されていれば、その答えを返す', async () => {
  const { h, onSettle } = setup();
  const ac = new AbortController();
  h.ask('s', { reason: 'captcha', message: 'x' });
  const waiting = h.wait('s', { sliceMs: 60_000, signal: ac.signal });
  h.forget('s');
  await expect(waiting).resolves.toEqual({ kind: 'aborted' });
  expect(onSettle).toHaveBeenLastCalledWith('s', { kind: 'aborted' });
  expect(h.current('s')).toBeNull();

  h.ask('s', { reason: 'captcha', message: 'y' });
  h.answer('s');
  expect(h.ask('s', { reason: 'captcha', message: 'y' })).toBeNull();
  await expect(h.wait('s', {})).resolves.toMatchObject({ kind: 'resumed' });
});
