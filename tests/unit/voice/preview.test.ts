import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import type { VoicePreview } from '@shared/voice';
import { registerPreviews } from '../../../src/main/voice/preview';

const { handle, waitForVoice } = vi.hoisted(() => ({ handle: vi.fn(), waitForVoice: vi.fn() }));
vi.mock('../../../src/main/ipc/handle', () => ({ handle }));
vi.mock('../../../src/main/voice/downloads', () => ({ waitForVoice }));
vi.mock('../../../src/main/store/settings', () => ({
  loadSettings: () => ({ onboarded: false, character: { voice: 'soft' }, call: { speed: 'slow' } }),
}));

function setup() {
  handle.mockClear();
  const issue = vi.fn();
  const generate = vi.fn();
  const playing = registerPreviews({ async synthesize(text, s, signal, emit) {
    generate(text, s.character.voice, s.call.speed);
    signal.throwIfAborted();
    emit(new Uint8Array([3, 1]));
    emit(new Uint8Array([4, 1]));
    return { audioMs: 1 };
  } }, issue);
  const sender = new EventEmitter();
  const handlers = Object.fromEntries(handle.mock.calls);
  const start = (req: VoicePreview) => handlers['voice:preview'](req, { sender });
  const stop = () => handlers['voice:previewEnd'](undefined, { sender });
  return { sender, issue, generate, playing, start, stop };
}

it('初回設定が終わる前に仮の声を選び、返した音声を鳴らす間だけマイクからの送信を抑える', async () => {
  const { sender, generate, playing, start, stop } = setup();
  expect(playing()).toBe(false);
  const bytes = await start({ text: '見本です。', voice: 'calm' });
  expect(Array.from(bytes)).toEqual([3, 1, 4, 1]);
  expect(generate).toHaveBeenCalledWith('見本です。', 'calm', 'slow');
  expect(playing()).toBe(true);
  stop();
  expect(playing()).toBe(false);
  expect(sender.listenerCount('destroyed')).toBe(0);
});

it('取得中に選び直したら最後の声だけ合成し、窓を閉じたら終了する', async () => {
  const { sender, issue, generate, playing, start } = setup();
  let ready!: () => void;
  const pending = new Promise<void>(resolve => { ready = resolve; });
  waitForVoice.mockReturnValueOnce(pending).mockReturnValueOnce(pending);
  const one = start({ text: '最初', voice: 'soft' });
  const two = start({ text: '最後', voice: 'crisp', speed: 'fast' });
  expect(generate).not.toHaveBeenCalled();
  ready();
  expect(await one).toBeNull();
  await two;
  expect(generate.mock.calls).toEqual([['最後', 'crisp', 'fast']]);
  expect(playing()).toBe(true);
  sender.emit('destroyed');
  expect(playing()).toBe(false);
  expect(issue).not.toHaveBeenCalled();
});

it('読み上げの取得失敗では音声を返さず、次の試聴を妨げない', async () => {
  const { issue, playing, start } = setup();
  waitForVoice.mockRejectedValueOnce(new Error('network'));
  const req = { text: '声', voice: 'soft' } as const;
  expect(await start(req)).toBeNull();
  expect(issue).toHaveBeenCalledWith('voice.tts.unavailable');
  expect(playing()).toBe(false);
  expect(await start(req)).toBeTruthy();
});
