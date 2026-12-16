import { expect, it, vi } from 'vitest';
import type { Settings } from '@shared/settings';
import { replies } from '../../../src/main/voice/reply';

function make() {
  const activity = vi.fn();
  const reply = replies({ synthesize: async () => ({ audioMs: 100 }) }, () => ({ lang: 'ja' }) as Settings, {
    activity, play: vi.fn(), level: vi.fn(), speaking: vi.fn(), error: vi.fn(),
  });
  return { reply, activity };
}

it('返事を出し終えても、読み上げがまだ鳴っていない間は話している扱いを保ち、鳴り終えてから待機へ戻す', () => {
  const { reply, activity } = make();
  reply.stream({ type: 'start', agentId: 'test', turnId: '1' });
  reply.stream({ type: 'delta', turnId: '1', text: '返事です。' });
  reply.stream({ type: 'end', turnId: '1', text: '返事です。' });
  // 合成待ち：まだ鳴っていないが、これから鳴る
  expect(reply.playing).toBe(false);
  expect(reply.pending).toBe(true);
  expect(activity).not.toHaveBeenCalled();
  reply.meter(1, 0.5);
  expect(activity.mock.calls).toEqual([[true]]);
  reply.meter(1, 0, true);
  expect(activity.mock.calls).toEqual([[true], [false]]);
  expect(reply.pending).toBe(false);
});

it('返事を流している途中で、鳴らす文が一時的に無くなっても待機に戻さない', () => {
  const { reply, activity } = make();
  reply.stream({ type: 'start', agentId: 'test', turnId: '1' });
  reply.stream({ type: 'delta', turnId: '1', text: '一つ目です。' });
  reply.meter(1, 0.5);
  reply.meter(1, 0, true); // 一つ目が鳴り終わった。次の文はまだ届いていない
  expect(activity.mock.calls).toEqual([[true]]);
  reply.stream({ type: 'delta', turnId: '1', text: '二つ目です。' });
  reply.stream({ type: 'end', turnId: '1', text: '一つ目です。二つ目です。' });
  reply.meter(2, 0.5);
  reply.meter(2, 0, true);
  expect(activity.mock.calls).toEqual([[true], [false]]);
});

it('合成待ちのまま合成に失敗したら、待機へ戻す（話しているのまま残さない）', () => {
  const { reply, activity } = make();
  reply.stream({ type: 'start', agentId: 'test', turnId: '1' });
  reply.stream({ type: 'end', turnId: '1', text: '返事です。' });
  expect(reply.pending).toBe(true);
  reply.stop();
  expect(reply.pending).toBe(false);
});
