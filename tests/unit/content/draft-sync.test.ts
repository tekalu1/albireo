// 主の窓の下書きの写し（draft-sync.ts）：変更をまとめ、失敗したら黙って捨てずにやり直す
import { afterEach, expect, it, vi } from 'vitest';
import { createDraftSync } from '../../../src/renderer/pleiad-adapter/draft-sync';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('変更をまとめてから写し、失敗したら間隔を空けてやり直す', async () => {
  vi.useFakeTimers();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const publish = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
  const sync = createDraftSync(publish);
  sync.start();
  sync.schedule(); // 続けて呼んでも 1 回にまとめる
  await vi.advanceTimersByTimeAsync(149);
  expect(publish).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(publish).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(999);
  expect(publish).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(publish).toHaveBeenCalledTimes(2);
  sync.stop();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(publish).toHaveBeenCalledTimes(2);
});

it('止めた後はやり直さず、始める前の予約も動かさない', async () => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const publish = vi.fn().mockRejectedValue(new Error('offline'));
  const sync = createDraftSync(publish);
  sync.schedule();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(publish).not.toHaveBeenCalled();
  sync.start();
  await vi.advanceTimersByTimeAsync(150);
  expect(publish).toHaveBeenCalledTimes(1);
  sync.stop();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(publish).toHaveBeenCalledTimes(1);
});
