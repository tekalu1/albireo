import { expect, it, vi } from 'vitest';
import { speechOptions } from '../../../src/main/voice/preferences';
import { speakerSelector } from '../../../src/renderer/voice/sink';
import { replies } from '../../../src/main/voice/reply';
import type { Settings } from '@shared/settings';

it('やわらかい F1、落ち着いた M2、はきはき F3 を通話と見本で使う', () => {
  expect(speechOptions('soft', 'mid')).toEqual({ sid: 0, speed: 1 });
  expect(speechOptions('calm', 'slow')).toEqual({ sid: 6, speed: 0.85 });
  expect(speechOptions('crisp', 'fast')).toEqual({ sid: 2, speed: 1.2 });
});

it('同じ返事の合成待ちの文にも変更後の声と速さを反映する', async () => {
  let settings = { lang: 'ja', character: { voice: 'soft' }, call: { speed: 'mid' } } as Settings;
  const options = vi.fn();
  const reply = replies({ async synthesize(_text, s) {
    options(speechOptions(s.character.voice, s.call.speed));
    return { audioMs: 50 };
  } }, () => settings, { play: vi.fn(), error: vi.fn(), level: vi.fn(), speaking: vi.fn(), activity: vi.fn() });
  reply.stream({ type: 'start', turnId: 'one', agentId: 'test' });
  reply.stream({ type: 'delta', turnId: 'one', text: 'はじめの文。次の文。' });
  settings = { lang: 'ja', character: { voice: 'calm' }, call: { speed: 'slow' } } as Settings;
  await vi.waitFor(() => expect(options).toHaveBeenCalledTimes(2));
  expect(options.mock.calls).toEqual([[{ sid: 0, speed: 1 }], [{ sid: 6, speed: 0.85 }]]);
});

it('出力の切り替えを順に待ち、同じ機器には再接続せず、失敗後も既定に戻せる', async () => {
  let finish!: () => void;
  const setSinkId = vi.fn(async (_id: string) => {})
    .mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }))
    .mockRejectedValueOnce(new Error('removed'));
  const select = speakerSelector({ setSinkId });
  const first = select('USB');
  const second = select('BT');
  await vi.waitFor(() => expect(setSinkId).toHaveBeenCalledTimes(1));
  finish();
  await first;
  await expect(second).rejects.toThrow('removed');
  await select('USB');
  await select();
  expect(setSinkId.mock.calls).toEqual([['USB'], ['BT'], ['']]);
});

it('機器を選べない環境では指定した試験音を既定に流さない', async () => {
  const select = speakerSelector({});
  await select();
  await expect(select('speaker')).rejects.toThrow('voice.speaker.unavailable');
});
