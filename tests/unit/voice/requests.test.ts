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
    activity(on) { if (on) requests.playback(1000); },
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
    [{ text: 'りんごが7個。', via: 'voice', replaceLast: false }],
    [{ text: 'りんごが7個。あと3個で？', via: 'voice', replaceLast: true }],
    [{ text: 'りんごが7個。あと3個で？数字で。', via: 'voice', replaceLast: true }],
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
  expect(send).toHaveBeenLastCalledWith({ text: 'Add two and three.', via: 'voice', replaceLast: true });
});

it.each([100, 1500])('読み上げ開始から%dms後に言い足したら認識中は止め、確定時に前の往復を置き換える', elapsed => {
  const { submit, requests, reply, send, play, hold } = call();
  submit('質問です。');
  requests.stream({ type: 'start', agentId: 'test', turnId: '1' });
  requests.stream({ type: 'delta', turnId: '1', text: '返事です。' });
  reply.meter(1, 0.5);
  requests.start(true, 1000 + elapsed);
  expect(hold).toHaveBeenCalledExactlyOnceWith(true);
  requests.start(true, 4000);
  submit('続きです。');
  expect(play).toHaveBeenLastCalledWith({ type: 'cancel' });
  expect(hold.mock.calls).toEqual([[true], [false]]);
  expect(send).toHaveBeenLastCalledWith({ text: '質問です。続きです。', via: 'voice', replaceLast: true });
});

it('短い答えが鳴り終わっても最初の音から1.5秒まではつなぐ', () => {
  const { submit, requests, reply } = call();
  submit('質問です。');
  requests.stream({ type: 'start', agentId: 'test', turnId: '1' });
  requests.stream({ type: 'delta', turnId: '1', text: 'はい。' });
  reply.meter(1, 0.5);
  reply.meter(1, 0, true);
  requests.stream({ type: 'end', turnId: '1', text: 'はい。' });
  requests.start(true, 2200);
  expect(requests.caption('続き。')).toBe('質問です。続き。');
});

it('雑音なら元の答えを再開し、読み上げの二文目でも最初の音から1501msなら別の依頼にする', () => {
  const { submit, requests, reply, send, hold } = call();
  submit('質問です。');
  requests.stream({ type: 'start', agentId: 'test', turnId: '1' });
  requests.stream({ type: 'delta', turnId: '1', text: '返事です。' });
  requests.start(true);
  requests.discard();
  expect(hold.mock.calls).toEqual([[true], [false]]);
  reply.meter(1, 0.5);
  expect(reply.playing).toBe(true);
  requests.playback(2000);
  requests.start(true, 2501);
  expect(reply.playing).toBe(false);
  submit('別の質問です。');
  expect(send).toHaveBeenLastCalledWith({ text: '別の質問です。', via: 'voice', replaceLast: false });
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

it('操作中の相づちは元の読み上げを再開する。終了後のお願いは新しい依頼として送る', () => {
  const { submit, requests, send, hold, reply } = call();
  submit('開いて。');
  requests.stream({ type:'start', turnId:'1', agentId:'agent' });
  requests.stream({ type:'tool', turnId:'1', phase:'start', name:'computer_open' });
  requests.start(true);
  submit('うん。');
  expect(send).toHaveBeenCalledOnce();
  expect(hold.mock.calls).toEqual([[true],[false]]);
  requests.stream({ type:'delta', turnId:'1', text:'完了を確認できませんでした。' });
  requests.stream({ type:'end', turnId:'1', text:'完了を確認できませんでした。' });
  expect(reply.queued).toBe(true);
  requests.start(true);
  submit('お願い。');
  expect(send).toHaveBeenLastCalledWith({ text:'お願い。', via:'voice', replaceLast:false });
});

it('相づちや笑い声だけは送らず、読み上げ中の保留を解く', () => {
  const { requests, send, hold } = call();
  requests.submit('質問です。');
  requests.start(true);
  requests.stream({ type: 'start', turnId: '1', agentId: 'test' });
  requests.stream({ type: 'delta', turnId: '1', text: '返事です。' });
  requests.start(true);
  requests.submit('ハハハ。');
  expect(hold).toHaveBeenLastCalledWith(false);
  expect(send).toHaveBeenCalledOnce();
  requests.submit('うん');
  requests.submit('はい。');
  expect(send).toHaveBeenCalledOnce();
});

it('操作中でも言い直しや別の依頼は送る', () => {
  const { submit, requests, send } = call();
  submit('検索して。');
  requests.stream({ type:'start', turnId:'1', agentId:'agent' });
  requests.stream({ type:'tool', turnId:'1', phase:'start', name:'browser_open' });
  requests.start(true);
  submit('やめて。');
  expect(send).toHaveBeenLastCalledWith({ text:'やめて。', via:'voice', replaceLast:false });
});
