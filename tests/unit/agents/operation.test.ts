import { afterEach, expect, it, vi } from 'vitest';
import { operationReply, operationWatch } from '../../../src/main/agents/operation';

afterEach(() => { vi.useRealTimers(); });

it.each([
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

it('道具が動いていない時間で止める。起動は長めに待ち、結果が返れば計り直す', () => {
  vi.useFakeTimers();
  const watch = operationWatch('ペイントを開いて', vi.fn());
  watch.begin('computer_open');
  vi.advanceTimersByTime(29_000);
  expect(watch.signal.aborted).toBe(false);
  // 起動の途中で 18 秒を過ぎても、computer_open の持ち時間（30 秒）までは止めない。
  watch.observe('computer_open', JSON.stringify({opened:'ペイント',window:1}));
  vi.advanceTimersByTime(29_000);
  expect(watch.signal.aborted).toBe(false);
  vi.advanceTimersByTime(1_000);
  expect(watch.signal.aborted).toBe(true);
});

it('通常の道具は 18 秒動きが無ければ止める。待機は timeoutMs を待てる', () => {
  vi.useFakeTimers();
  const first = operationWatch('窓を調べて', vi.fn());
  first.begin('computer_elements');
  vi.advanceTimersByTime(17_999);
  expect(first.signal.aborted).toBe(false);
  vi.advanceTimersByTime(1);
  expect(first.signal.aborted).toBe(true);

  const second = operationWatch('アプリの表示を見て', vi.fn());
  second.begin('computer_wait_until', { timeoutMs: 30_000 });
  vi.advanceTimersByTime(34_999);
  expect(second.signal.aborted).toBe(false);
  vi.advanceTimersByTime(1);
  expect(second.signal.aborted).toBe(true);
});

it('同じ失敗は 3 回、同じ一覧は 5 回続いたときに止める。未確認の 1 回では止めない', () => {
  vi.useFakeTimers();
  const errors = operationWatch('開いて', vi.fn());
  errors.begin('computer_open');
  errors.observe('computer_open', 'computer.openUnverified');
  expect(errors.signal.aborted).toBe(false);
  errors.observe('computer_open', 'computer.openUnverified');
  expect(errors.signal.aborted).toBe(false);
  errors.observe('computer_open', 'computer.openUnverified');
  expect(errors.signal.aborted).toBe(true);

  const reads = operationWatch('一覧を見て', vi.fn());
  for (let i = 0; i < 4; i++) {
    reads.begin('computer_windows');
    reads.observe('computer_windows', '[]');
    expect(reads.signal.aborted).toBe(false);
  }
  reads.begin('computer_windows');
  reads.observe('computer_windows', '[]');
  expect(reads.signal.aborted).toBe(true);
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

it('失敗は短く一言で伝え、確認できた起動は決まり文句を足さず黙る。未確認の結果は文にしない', () => {
  expect(operationWatch('開いて',()=>{}).failure).toBe('操作を確認できなかったので止めました。');
  expect(operationWatch('open it',()=>{}).failure).toBe('I couldn’t verify the action, so I stopped.');
  expect(operationReply(JSON.stringify({opened:'explorer',window:1}),'エクスプローラーを開いて')).toBe('');
  expect(operationReply(JSON.stringify({opened:'notepad',window:1}),'Open Notepad')).toBe('');
  expect(operationReply(JSON.stringify({opened:'ペイント',window:3}), 'ペイントを開いて')).toBe('');
  expect(operationReply(JSON.stringify({opened:'Paint',window:3}), 'Open Paint')).toBe('');
  expect(operationReply(JSON.stringify({opened:'謎ツール',window:3}), '謎ツールを開いて')).toBe('');
  expect(operationReply(JSON.stringify({display:'105',window:1}),'電卓で 15×7')).toBe('105。');
  expect(operationReply(JSON.stringify({display:'105',window:1}),'Calculate 15*7')).toBe('105.');
  expect(operationReply(JSON.stringify({opened:'ペイント',window:null,unverified:true}), 'ペイントを開いて')).toBeUndefined();
  expect(operationReply('computer.openUnverified','エクスプローラーを開いて')).toBeUndefined();
});
