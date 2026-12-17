import { afterEach, expect, it, vi } from 'vitest';
import { operationReply, operationWatch } from '../../../src/main/agents/operation';

afterEach(() => { vi.useRealTimers(); });

it.each([
  ['エクスプローラーを開いて', 18_000, '確認しています。'],
  ['処理が終わるまで30秒待って', 48_000, '確認しています。'],
  ['Wait until the window changes', 48_000, 'Still checking.'],
] as const)('明示された待機だけを1回分許容し、途中の実況は長引いたときだけ短く1回言う (%s)', (request,ms,notice) => {
  vi.useFakeTimers();
  const progress = vi.fn();
  const watch = operationWatch(request,progress);
  watch.begin();
  vi.advanceTimersByTime(1000);
  watch.begin('computer_wait_until',{timeoutMs:30_000});
  vi.advanceTimersByTime(8999);
  expect(progress).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(progress).toHaveBeenCalledExactlyOnceWith(notice);
  watch.begin('computer_wait_until',{timeoutMs:60_000});
  vi.advanceTimersByTime(ms - 10001);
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

it('失敗は短く一言で伝え、起動の完了は決まり文句を足さず黙る', () => {
  expect(operationWatch('開いて',()=>{}).failure).toBe('操作を確認できなかったので止めました。');
  expect(operationWatch('open it',()=>{}).failure).toBe('I couldn’t verify the action, so I stopped.');
  expect(operationReply(JSON.stringify({opened:'explorer',window:1}),'エクスプローラーを開いて')).toBe('');
  expect(operationReply(JSON.stringify({opened:'notepad',window:1}),'Open Notepad')).toBe('');
  expect(operationReply(JSON.stringify({display:'105',window:1}),'電卓で 15×7')).toBe('105。');
  expect(operationReply(JSON.stringify({display:'105',window:1}),'Calculate 15*7')).toBe('105.');
  expect(operationReply('computer.openUnverified','エクスプローラーを開いて')).toBeUndefined();
});
