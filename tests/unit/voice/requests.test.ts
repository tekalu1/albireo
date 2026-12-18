import { expect, it, vi } from 'vitest';
import type { Settings } from '@shared/settings';
import { voiceRequests } from '../../../src/main/voice/requests';
import { replies } from '../../../src/main/voice/reply';

function call() {
  let n = 0;
  const send = vi.fn(() => ({ turnId: String(++n) }));
  const play = vi.fn(), hold = vi.fn();
  const reply = replies({ synthesize: async () => ({ audioMs: 100 }) }, () => ({ lang: 'ja' }) as Settings, {
    play, level: vi.fn(), speaking: vi.fn(), error: vi.fn(), activity: vi.fn(),
  });
  const requests = voiceRequests(send, reply, hold);
  const submit = (text: string) => requests.submit(text);
  return { requests, submit, reply, send, play, hold };
}

it('返事を待っている間に話した次の依頼は、前の依頼を取り消さず別の言葉として送る', () => {
  const { submit, send } = call();
  submit('絵を描いて。');
  submit('やっぱり猫にして。');
  expect(send.mock.calls).toEqual([
    [{ text: '絵を描いて。', via: 'voice' }],
    [{ text: 'やっぱり猫にして。', via: 'voice' }],
  ]);
});

it('返事が鳴っているときに話し始めたら、割り込みが効く設定では読み上げを止める', () => {
  const { submit, requests, reply, play } = call();
  submit('質問です。');
  requests.stream({ type: 'start', agentId: 'test', turnId: '1' });
  requests.stream({ type: 'delta', turnId: '1', text: '返事です。' });
  expect(reply.queued).toBe(true);
  requests.start(true);
  expect(play).toHaveBeenLastCalledWith({ type: 'cancel' });
});

it('確定した字幕は前の発話とつなげず、そのまま送る', () => {
  const { submit, requests, send } = call();
  submit('最初。');
  requests.stream({ type: 'start', agentId: 'test', turnId: '1' });
  requests.stream({ type: 'end', turnId: '1', text: '返事です。' });
  submit('次。');
  expect(send).toHaveBeenLastCalledWith({ text: '次。', via: 'voice' });
});

it('相づちや笑い声だけは送らない', () => {
  const { requests, send } = call();
  expect(requests.submit('うん')).toBe(false);
  expect(requests.submit('ハハハ。')).toBe(false);
  expect(send).not.toHaveBeenCalled();
});

it('操作中は認識中だけ読み上げを保留し、雑音なら再開する。頼みごとは新しい依頼として送る', () => {
  const { submit, requests, send, hold } = call();
  submit('開いて。');
  requests.stream({ type: 'start', turnId: '1', agentId: 'agent' });
  requests.stream({ type: 'tool', turnId: '1', phase: 'start', name: 'computer_open' });
  requests.start(true);
  expect(hold).toHaveBeenLastCalledWith(true);
  requests.discard();
  expect(hold).toHaveBeenLastCalledWith(false);
  requests.start(true);
  submit('やめて。');
  expect(hold).toHaveBeenLastCalledWith(false);
  expect(send).toHaveBeenLastCalledWith({ text: 'やめて。', via: 'voice' });
});

it('操作中の相づちと「お願い」だけは送らず、読み上げの保留を解く', () => {
  const { submit, requests, send, hold } = call();
  submit('検索して。');
  requests.stream({ type: 'start', turnId: '1', agentId: 'agent' });
  requests.stream({ type: 'tool', turnId: '1', phase: 'start', name: 'browser_open' });
  requests.start(true);
  expect(submit('お願い。')).toBe(false);
  expect(hold).toHaveBeenLastCalledWith(false);
  expect(send).toHaveBeenCalledOnce();
});

it.each(['reset', 'stop'] as const)('マイク切替や手動停止で保留を解く (%s)', action => {
  const { submit, requests, hold } = call();
  submit('開いて。');
  requests.stream({ type: 'start', turnId: '1', agentId: 'agent' });
  requests.stream({ type: 'tool', turnId: '1', phase: 'start', name: 'computer_open' });
  requests.start(true);
  requests[action]();
  expect(hold).toHaveBeenLastCalledWith(false);
});
