import { expect, it, vi } from 'vitest';
import type { Settings } from '@shared/settings';
import type { AgentStreamEvent } from '@shared/agent';
import { voiceRequests } from '../../../src/main/voice/requests';
import { replies } from '../../../src/main/voice/reply';

function call() {
  let n = 0;
  const send = vi.fn(() => ({ turnId: String(++n) }));
  const play = vi.fn(), hold = vi.fn();
  const reply = replies({ synthesize: async () => ({ audioMs: 100 }) }, () => ({ lang: 'ja' }) as Settings, {
    activity(on) { if (on) requests.reset(); },
    play, level: vi.fn(), speaking: vi.fn(), error: vi.fn(),
  });
  const requests = voiceRequests(send, reply, hold);
  const submit = (text: string) => requests.submit(requests.caption(text));
  return { requests, submit, reply, send, play, hold };
}

it('考え中に確定した続きは前の全文と送り直す。途中の字幕や古い終了通知を重ねない', () => {
  const { submit, requests, send, hold } = call();
  submit('りんごが7個。');
  requests.start(true);
  requests.stream({ type: 'start', agentId: 'test', turnId: '1' });
  expect(requests.caption('あと')).toBe('りんごが7個。あと');
  submit('あと3個で？');
  requests.stream({ type: 'end', turnId: '1', text: '' });
  requests.start(false);
  submit('数字で。');
  expect(send.mock.calls).toEqual([
    [{ text: 'りんごが7個。', via: 'voice' }],
    [{ text: 'りんごが7個。あと3個で？', via: 'voice' }],
    [{ text: 'りんごが7個。あと3個で？数字で。', via: 'voice' }],
  ]);
  expect(hold.mock.calls).toEqual([[true], [false], [true], [false]]);
});

it('認識中に返事の文字が届き終わっても、まだ鳴っていなければ古い合成音を捨ててつなぐ', () => {
  const { submit, requests, reply, play, send } = call();
  submit('Add two');
  requests.start(true);
  requests.stream({ type: 'start', agentId: 'test', turnId: '1' });
  requests.stream({ type: 'end', turnId: '1', text: '返事です。' });
  expect(reply.queued).toBe(true);
  submit('and three.');
  expect(play).toHaveBeenLastCalledWith({ type: 'cancel' });
  reply.meter(1, 0.5);
  expect(reply.playing).toBe(false);
  expect(send).toHaveBeenLastCalledWith({ text: 'Add two and three.', via: 'voice' });
});

it('雑音なら元の答えを再開し、実際に鳴り始めた後の割り込みは別の依頼にする', () => {
  const { submit, requests, reply, send, hold } = call();
  submit('質問です。');
  requests.stream({ type: 'start', agentId: 'test', turnId: '1' });
  requests.stream({ type: 'delta', turnId: '1', text: '返事です。' });
  requests.start(true);
  requests.discard();
  expect(hold.mock.calls).toEqual([[true], [false]]);
  reply.meter(1, 0.5);
  expect(reply.playing).toBe(true);
  requests.start(true);
  expect(reply.playing).toBe(false);
  submit('別の質問です。');
  expect(send).toHaveBeenLastCalledWith({ text: '別の質問です。', via: 'voice' });
});

it.each<AgentStreamEvent>([
  { type: 'start', turnId: 'typed', agentId: 'test' },
  { type: 'error', turnId: '1', message: 'error' },
  { type: 'end', turnId: '1', text: '' },
  { type: 'tool', turnId: '1', name: 'example', phase: 'start' },
])('別の依頼・失敗・空の終了・操作の開始で前の文を持ち越さない ($type)', event => {
  const { submit, requests } = call();
  submit('最初。');
  requests.stream({ type: 'start', turnId: '1', agentId: 'test' });
  requests.stream(event);
  expect(requests.caption('次。')).toBe('次。');
});

it.each(['reset', 'stop'] as const)('マイク切替や手動停止で保留を解く (%s)', action => {
  const { submit, requests, hold } = call();
  submit('最初。');
  requests.start(true);
  requests[action]();
  expect(hold).toHaveBeenLastCalledWith(false);
  expect(requests.caption('次。')).toBe('次。');
});
