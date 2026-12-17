import { afterEach, expect, it, vi } from 'vitest';
import { operationWatch } from '../../../src/main/agents/operation';

afterEach(() => { vi.useRealTimers(); });

it.each([
  ['エクスプローラーを開いて', 18_000],
  ['処理が終わるまで30秒待って', 48_000],
  ['Wait until the window changes', 48_000],
] as const)('明示された待機だけを1回分許容し、同じ待機を繰り返しても期限を延ばさない (%s)', (request,ms) => {
  vi.useFakeTimers();
  const progress = vi.fn();
  const watch = operationWatch(request,progress);
  watch.begin();
  vi.advanceTimersByTime(1000);
  watch.begin('computer_wait_until',{timeoutMs:30_000});
  vi.advanceTimersByTime(4000);
  expect(progress).toHaveBeenCalledOnce();
  watch.begin('computer_wait_until',{timeoutMs:60_000});
  vi.advanceTimersByTime(ms - 5001);
  expect(watch.signal.aborted).toBe(false);
  vi.advanceTimersByTime(1);
  expect(watch.signal.aborted).toBe(true);
  expect(progress).toHaveBeenCalledOnce();
});

it('完了または停止後は遅れて状況を読まない', () => {
  vi.useFakeTimers();
  const progress = vi.fn();
  const watch = operationWatch('開いて',progress);
  watch.begin('computer_open');
  watch.clear();
  vi.advanceTimersByTime(60000);
  expect(progress).not.toHaveBeenCalled();
  expect(watch.signal.aborted).toBe(false);
});
