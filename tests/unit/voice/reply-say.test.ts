import { expect, it, vi } from 'vitest';
import type { Settings } from '@shared/settings';
import { replies } from '../../../src/main/voice/reply';

function make(synthesize: () => Promise<{ audioMs: number }> = async () => ({ audioMs: 100 })) {
  return replies({ synthesize }, () => ({ lang: 'ja' }) as Settings,
    { play: vi.fn(), level: vi.fn(), error: vi.fn(), speaking: vi.fn(), activity: vi.fn() });
}

it('say は鳴り終わったら true、止められたら false で返る', async () => {
  const reply = make();
  const done = reply.say('バイバイ');
  reply.meter(1, 0.5);
  reply.meter(1, 0, true);
  await expect(done).resolves.toBe(true);
  const cancelled = reply.say('バイバイ');
  reply.stop();
  await expect(cancelled).resolves.toBe(false);
});

it('say は読み上げ中に割り込まれたら false で返る', async () => {
  const reply = make();
  const done = reply.say('おやすみなさい');
  reply.meter(1, 0.5);
  reply.interrupt();
  await expect(done).resolves.toBe(false);
});

it('say は鳴らせなかった（合成の失敗）でも true で返る', async () => {
  const reply = make(async () => { throw new Error('tts'); });
  await expect(reply.say('バイバイ')).resolves.toBe(true);
});
