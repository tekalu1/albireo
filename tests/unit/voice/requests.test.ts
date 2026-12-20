import { expect, it, vi } from 'vitest';
import type { Settings } from '@shared/settings';
import { voiceRequests } from '../../../src/main/voice/requests';
import { replies } from '../../../src/main/voice/reply';

it('作業中に切れ端が続いても保留を解き、次の依頼を受け取る', () => {
  const { requests, submit, hold, send, play } = call();
  requests.stream({ type: 'start', agentId: 'test', turnId: '1' });
  expect(submit('the team')).toBe(false);
  requests.stream({ type: 'tool', turnId: '1', phase: 'start', name: 'run' });
  play.mockClear();
  for (const text of ['with', 'Draft an', 'an email.', '[click]', '...', 'uh uh', '[keyboard typing]', '(sound of typing)', 'この表を']) {
    requests.hold(true);
    expect(submit(text)).toBe(false);
    expect(hold).toHaveBeenLastCalledWith(false);
  }
  expect(send).not.toHaveBeenCalled();
  expect(play).not.toHaveBeenCalledWith({ type: 'cancel' });
  expect(submit('Leave it as a draft.')).toBe(true);
  expect(send).toHaveBeenCalledOnce();
  requests.stream({ type: 'end', turnId: '1', text: 'Done' });
  expect(submit('the team')).toBe(true);
});

it.each(['Stop.', 'Wait', 'Save it', 'Email me', 'Undo', 'Try again', 'Scroll down', 'Why?', '開いて', '止めて'])('作業中でも短い指示を送る (%s)', text => {
  const { requests, submit, send } = call();
  requests.stream({ type: 'start', agentId: 'test', turnId: '1' });
  expect(submit(text)).toBe(true);
  expect(send).toHaveBeenCalledWith({ text, via: 'voice' });
});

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

it('返事が鳴っているときに声が入ったら、割り込みが効く設定では読み上げを一時停止にとどめ、頼みと決まったら止める', () => {
  const { submit, requests, reply, play, hold } = call();
  submit('質問です。');
  requests.stream({ type: 'start', agentId: 'test', turnId: '1' });
  requests.stream({ type: 'delta', turnId: '1', text: '返事です。' });
  expect(reply.queued).toBe(true);
  play.mockClear();
  requests.hold(true);
  expect(hold).toHaveBeenLastCalledWith(true);
  expect(play).not.toHaveBeenCalledWith({ type: 'cancel' });
  submit('次の質問です。');
  expect(play).toHaveBeenCalledWith({ type: 'cancel' });
  expect(hold).toHaveBeenLastCalledWith(false);
});

it('読み上げを一時停止した声が雑音・相づちだったら、止めた所から読み上げを続ける', () => {
  const { submit, requests, play, hold } = call();
  submit('質問です。');
  requests.stream({ type: 'start', agentId: 'test', turnId: '1' });
  requests.stream({ type: 'delta', turnId: '1', text: '返事です。' });
  play.mockClear();
  requests.hold(true);
  requests.discard();
  expect(hold).toHaveBeenLastCalledWith(false);
  requests.hold(true);
  expect(submit('うん。')).toBe(false);
  expect(hold).toHaveBeenLastCalledWith(false);
  expect(play).not.toHaveBeenCalledWith({ type: 'cancel' });
  requests.stream({ type: 'delta', turnId: '1', text: '続きです。' });
  expect(segs(play)).toEqual(['続きです。']);
});

it.each(['止めて', 'ちょっと待って。', 'ストップ', 'Stop.'])('読み上げ中の停止の言葉（%s）は、その場で止めて AI には送らない', text => {
  const { submit, requests, play, send } = call();
  submit('質問です。');
  requests.stream({ type: 'start', agentId: 'test', turnId: '1' });
  requests.stream({ type: 'delta', turnId: '1', text: '返事です。' });
  requests.stream({ type: 'end', turnId: '1', text: '返事です。' });
  requests.hold(true);
  expect(submit(text)).toBe(false);
  expect(play).toHaveBeenLastCalledWith({ type: 'cancel' });
  expect(send).toHaveBeenCalledOnce();
});

it('作業中の停止の言葉は、読み上げを止めたうえで、これまでどおり AI にも送る', () => {
  const { submit, requests, play, send } = call();
  submit('絵を描いて。');
  requests.stream({ type: 'start', agentId: 'test', turnId: '1' });
  requests.stream({ type: 'delta', turnId: '1', text: 'いま描いています。' });
  requests.hold(true);
  expect(submit('止めて。')).toBe(true);
  expect(play).toHaveBeenCalledWith({ type: 'cancel' });
  expect(send).toHaveBeenLastCalledWith({ text: '止めて。', via: 'voice' });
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
  requests.stream({ type: 'tool', turnId: '1', phase: 'start', name: 'computer_batch' });
  requests.hold(true);
  expect(hold).toHaveBeenLastCalledWith(true);
  requests.discard();
  expect(hold).toHaveBeenLastCalledWith(false);
  requests.hold(true);
  submit('やめて。');
  expect(hold).toHaveBeenLastCalledWith(false);
  expect(send).toHaveBeenLastCalledWith({ text: 'やめて。', via: 'voice' });
});

it('操作中の相づちと「お願い」だけは送らず、読み上げの保留を解く', () => {
  const { submit, requests, send, hold } = call();
  submit('検索して。');
  requests.stream({ type: 'start', turnId: '1', agentId: 'agent' });
  requests.stream({ type: 'tool', turnId: '1', phase: 'start', name: 'hand_to_user' });
  requests.hold(true);
  expect(submit('お願い。')).toBe(false);
  expect(hold).toHaveBeenLastCalledWith(false);
  expect(send).toHaveBeenCalledOnce();
});

// sendTurn が作業中の回へ足したときと同じ（同じ回の turnId を返し、user の知らせを流す）
function steerInto(c: ReturnType<typeof call>, turnId: string) {
  c.send.mockImplementationOnce(() => {
    c.requests.stream({ type: 'user', turnId });
    return { turnId, steer: 'steer-1' } as { turnId: string };
  });
}
const segs = (play: ReturnType<typeof vi.fn>) => play.mock.calls.map(([e]) => e).filter(e => e.type === 'seg').map(e => e.text);

it('鳴っている最中に話して一時停止し、そのまま言い足したら、同じ回の最後の返事は読み上げに回る', () => {
  const c = call();
  const { requests, play } = c;
  requests.submit('絵を描いて。');
  requests.stream({ type: 'start', turnId: '1', agentId: 'agent' });
  requests.stream({ type: 'delta', turnId: '1', text: 'いま描いています。' });
  expect(segs(play)).toEqual(['いま描いています。']);
  requests.hold(true);
  // 言い足すと、一時停止していた音を止め、同じ回の最後の返事から読む
  steerInto(c, '1');
  requests.submit('猫にして。');
  expect(play).toHaveBeenCalledWith({ type: 'cancel' });
  requests.stream({ type: 'delta', turnId: '1', text: '描けました。' });
  requests.stream({ type: 'end', turnId: '1', text: 'いま描いています。描けました。' });
  expect(segs(play)).toEqual(['いま描いています。', '描けました。']);
});

it('鳴っている最中に「止めて」と言ったら、同じ回の続きは読まない', () => {
  const { requests, play } = call();
  requests.submit('絵を描いて。');
  requests.stream({ type: 'start', turnId: '1', agentId: 'agent' });
  requests.stream({ type: 'delta', turnId: '1', text: 'いま描いています。' });
  requests.hold(true);
  requests.submit('止めて');
  requests.stream({ type: 'delta', turnId: '1', text: '止めた後の文です。' });
  requests.stream({ type: 'end', turnId: '1', text: 'いま描いています。止めた後の文です。' });
  expect(segs(play)).toEqual(['いま描いています。']);
});

it('作業中に文字で足した頼みの後の、同じ回の返事は読み上げに回る', () => {
  const { requests, play } = call();
  requests.submit('絵を描いて。');
  requests.stream({ type: 'start', turnId: '1', agentId: 'agent' });
  requests.stream({ type: 'delta', turnId: '1', text: 'いま描いています。' });
  requests.stream({ type: 'tool', turnId: '1', phase: 'start', name: 'run' });
  // 文字の入力欄から足した（声の経路を通らない）。sendTurn が user を流す
  requests.stream({ type: 'user', turnId: '1' });
  expect(play).toHaveBeenLastCalledWith({ type: 'cancel' });
  requests.stream({ type: 'delta', turnId: '1', text: '描けました。' });
  requests.stream({ type: 'end', turnId: '1', text: '描けました。' });
  expect(segs(play)).toEqual(['いま描いています。', '描けました。']);
});

it.each(['screenshot', 'run', 'left_click'])('鳴らす物が無い間の物音で、作業中の頼みの返事を黙らせない（最初の道具が %s）', name => {
  const { requests, play, hold } = call();
  requests.submit('絵を描いて。');
  requests.stream({ type: 'start', turnId: '1', agentId: 'agent' });
  requests.stream({ type: 'tool', turnId: '1', phase: 'start', name });
  play.mockClear();
  // 操作中の声は読み上げを一時停止にとどめ、雑音ならすぐ再開する（取り消さない）
  requests.hold(true);
  expect(hold).toHaveBeenLastCalledWith(true);
  requests.discard();
  expect(hold).toHaveBeenLastCalledWith(false);
  expect(play).not.toHaveBeenCalledWith({ type: 'cancel' });
  requests.stream({ type: 'delta', turnId: '1', text: '描けました。' });
  requests.stream({ type: 'end', turnId: '1', text: '描けました。' });
  expect(segs(play)).toEqual(['描けました。']);
});

it('操作中に言い足した声は、保留で止めていた音を捨てて保留を解き、その回の返事は読み続ける', () => {
  const c = call();
  const { requests, play, hold } = c;
  requests.submit('開いて。');
  requests.stream({ type: 'start', turnId: '1', agentId: 'agent' });
  requests.stream({ type: 'delta', turnId: '1', text: '開いています。' });
  requests.stream({ type: 'tool', turnId: '1', phase: 'start', name: 'run' });
  requests.hold(true);
  expect(hold).toHaveBeenLastCalledWith(true);
  steerInto(c, '1');
  requests.submit('それも閉じて。');
  expect(play).toHaveBeenCalledWith({ type: 'cancel' });
  expect(hold).toHaveBeenLastCalledWith(false);
  requests.stream({ type: 'delta', turnId: '1', text: '閉じました。' });
  requests.stream({ type: 'end', turnId: '1', text: '閉じました。' });
  expect(segs(play)).toEqual(['開いています。', '閉じました。']);
});

it.each(['reset', 'stop'] as const)('マイク切替や手動停止で保留を解く (%s)', action => {
  const { submit, requests, hold } = call();
  submit('開いて。');
  requests.stream({ type: 'start', turnId: '1', agentId: 'agent' });
  requests.stream({ type: 'tool', turnId: '1', phase: 'start', name: 'computer_batch' });
  requests.hold(true);
  requests[action]();
  expect(hold).toHaveBeenLastCalledWith(false);
});

it('声を止めている間に届いた start・end でも working を追う', () => {
  const { submit, requests, send } = call();
  submit('質問です。');
  requests.stream({ type: 'start', turnId: '1', agentId: 'test' });
  requests.stream({ type: 'delta', turnId: '1', text: '返事です。' });
  requests.hold(true);
  requests.track({ type: 'start', turnId: '2', agentId: 'test' });
  submit('止めて');
  expect(send).toHaveBeenLastCalledWith({ text: '止めて', via: 'voice' });
});

it('文字で頼んだ回でも、道具が走っている間は操作中として読み上げを保留する', () => {
  const { requests, play, hold } = call();
  // 声で送っていない回（voiceTurn が無い）の道具
  requests.stream({ type: 'start', turnId: 't', agentId: 'agent' });
  requests.stream({ type: 'delta', turnId: 't', text: '開いています。' });
  requests.stream({ type: 'tool', turnId: 't', phase: 'start', name: 'left_click' });
  play.mockClear();
  requests.hold(true);
  expect(hold).toHaveBeenLastCalledWith(true);
  requests.discard();
  expect(hold).toHaveBeenLastCalledWith(false);
  expect(play).not.toHaveBeenCalledWith({ type: 'cancel' });
  requests.stream({ type: 'delta', turnId: 't', text: '開きました。' });
  expect(segs(play)).toEqual(['開きました。']);
});
