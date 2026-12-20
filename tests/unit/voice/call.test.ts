import { afterEach, expect, it, vi } from 'vitest';
import { listen } from '../../../src/main/voice/listening';
import { pcmOf, rmsOfS16 } from '../../../src/main/voice/pcm.mjs';
import { createReplyReader } from '../../../src/main/voice/reply-reader.mjs';
import { holdFor } from '../../../src/main/voice/turn-hold.mjs';
import { downsample, floatTo16BitPcm, s16leToFloat32 } from '../../../src/renderer/voice/pcm.mjs';
import { phrases, replies } from '../../../src/main/voice/reply';
import type { Settings } from '@shared/settings';

afterEach(() => { vi.useRealTimers(); });

it('英語の小数点を保ち、差分が日本語の句点まで来たらすぐ読み、コードは省く', () => {
  const lines: string[] = [];
  const reader = createReplyReader({
    say: text => lines.push(text), phrases: { code: 'コード', log: 'ログ', table: '表' },
  });
  reader.push('3.');
  reader.push('14 です。Next');
  expect(lines).toEqual(['3.14 です。']);
  reader.push(' sentence! Last\n```\nsecret\n```');
  reader.end();
  expect(lines).toEqual(['3.14 です。', 'Next sentence!', 'Last', 'コード']);
});

it('画面に出したコード・表・ログの決まり文句は自動で足さず読み上げない', () => {
  expect(phrases).toEqual({ code: '', table: '', log: '' });
  const lines: string[] = [];
  const reader = createReplyReader({ say: text => lines.push(text), phrases });
  reader.push('見てください。\n```\nsecret\n```\n| a | b |\n');
  reader.end();
  expect(lines).toEqual(['見てください。']);
});

it('1 文目は 40 字を超えたら切れ目（空白・読点）で切り、語の途中では切らない', () => {
  // 空白のある文は 40 字を超えたところで直前の空白に戻って切る（最初の音を早く）
  const lines: string[] = [];
  const reader = createReplyReader({ say: text => lines.push(text), phrases });
  reader.push('hello world ' + 'x'.repeat(50));
  expect(lines).toEqual(['hello world']);
  reader.end();
  expect(lines).toEqual(['hello world', 'x'.repeat(50)]);
  // 句読点も空白も無い日本語は 40 字では切らず、従来どおり文の終わり（最大 80 字）まで待つ
  const ja: string[] = [];
  const readerJa = createReplyReader({ say: text => ja.push(text), phrases });
  readerJa.push('あ'.repeat(50));
  expect(ja).toEqual([]);
  readerJa.end();
  expect(ja).toEqual(['あ'.repeat(50)]);
});

it('取り込みは 48 → 16 kHz、読み上げは 44.1 → 24 kHz にし、音量と符号を保つ', () => {
  const samples = downsample(new Float32Array(4800).fill(-0.5), 48000, 16000);
  const bytes = new Uint8Array(floatTo16BitPcm(samples));
  expect(bytes.length).toBe(3200);
  expect(rmsOfS16(bytes)).toBeCloseTo(0.5);
  const audio = pcmOf({ samples: new Float32Array(4410).fill(0.25), sampleRate: 44100 }, 24000);
  expect(audio.length).toBe(4800);
  const first = s16leToFloat32(audio.subarray(0, 13));
  const rest = s16leToFloat32(audio.subarray(13), first.carry);
  expect(rest.samples[0]).toBeCloseTo(0.25);
  expect(first.samples.length + rest.samples.length).toBe(2400);
});

it('途中の字幕を出す。言葉の切れ目を待って一度だけ確定し、ミュートで残りを捨てる', async () => {
  vi.useFakeTimers();
  const transcript = vi.fn(), start = vi.fn();
  const mic = listen({ transcribe: async () => ({ text: 'こんにちは。', model: 'cohere-transcribe-2.0' as const, tookMs: 5 }) }, 'ja',
    { transcript, start, discard: vi.fn(), error: vi.fn() });
  const speak = async () => {
    for (let i = 0; i < 10; i++) {
      mic.push(new Uint8Array(3200).fill(i < 4 ? 20 : 0));
      await vi.advanceTimersByTimeAsync(100);
    }
  };
  await speak();
  expect(transcript).toHaveBeenCalledWith('こんにちは。', false);
  expect(start).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(750);
  expect(transcript).toHaveBeenLastCalledWith('こんにちは。', true, expect.objectContaining({ similarity: null }));
  await speak();
  mic.close();
  await vi.advanceTimersByTimeAsync(2000);
  expect(transcript.mock.calls.filter(([, final]) => final)).toHaveLength(1);
});

it('文末は最後の声から約780msで確定し、発話開始は物音と区別して最初の声から数える', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  const transcript = vi.fn(), start = vi.fn();
  const mic = listen({ transcribe: async () => ({ text: 'こんにちは。', model: 'cohere-transcribe-2.0' as const, tookMs: 5 }) }, 'ja',
    { transcript, start, discard: vi.fn(), error: vi.fn() });
  const input = async (voiced: number, silent: number) => {
    for (let i = 0; i < voiced + silent; i++) {
      mic.push(new Uint8Array(3200).fill(i < voiced ? 20 : 0));
      await vi.advanceTimersByTimeAsync(100);
    }
  };
  await input(1, 6);
  expect(start).not.toHaveBeenCalled();
  await input(4, 6);
  expect(start).toHaveBeenCalledExactlyOnceWith(10_700);
  expect(transcript.mock.calls.some(([, final]) => final)).toBe(false);
  await vi.advanceTimersByTimeAsync(125);
  expect(transcript).toHaveBeenLastCalledWith('こんにちは。', true, expect.objectContaining({ similarity: null }));
  mic.close();
});

it('文末の言い切り（て・た・る など）は短く待ち、助詞で終わる続きは長く待つ', () => {
  expect(holdFor('見せて', 1200)).toBe(780);
  expect(holdFor('明日の天気を調べて', 1200)).toBe(780);
  expect(holdFor('ファイルを開いた', 1200)).toBe(780);
  expect(holdFor('それで', 1200)).toBe(1800);
  expect(holdFor('明日の天気を', 1200)).toBe(1800);
});

it('まとめ待ちの期限ちょうどで送る（100ms の見回しで遅らせない）', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  const transcript = vi.fn();
  const mic = listen({ transcribe: async () => ({ text: '見せて', model: 'cohere-transcribe-2.0' as const, tookMs: 5 }) }, 'ja',
    { transcript, start: vi.fn(), discard: vi.fn(), error: vi.fn() });
  for (let i = 0; i < 9; i++) {
    mic.push(new Uint8Array(3200).fill(i < 4 ? 20 : 0));
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(transcript.mock.calls.some(([, final]) => final)).toBe(false);
  // 最後の声は 10,300。文末の待ちは 780ms なので 11,080 で送る
  await vi.advanceTimersByTimeAsync(179);
  expect(transcript.mock.calls.some(([, final]) => final)).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(transcript).toHaveBeenLastCalledWith('見せて', true, expect.objectContaining({ similarity: null }));
  mic.close();
});

it('割り込み後は以前の合成結果・音量・残りの返事を捨てる', async () => {
  const play = vi.fn(), level = vi.fn();
  let finish!: () => void;
  const synthesize = vi.fn(async (_text, _settings, _signal, emit) => {
    await new Promise<void>(resolve => { finish = resolve; });
    emit(new Uint8Array(100));
    return { audioMs: 1 };
  });
  const reply = replies({ synthesize }, () => ({ lang: 'ja' }) as Settings,
    { play, level, error: vi.fn(), speaking: vi.fn(), activity: vi.fn() });
  reply.stream({ type: 'start', turnId: 'one', agentId: 'test' });
  reply.stream({ type: 'delta', turnId: 'one', text: 'はい。次です。' });
  reply.stop();
  finish();
  await vi.waitFor(() => expect(synthesize.mock.settledResults[0].type).toBe('fulfilled'));
  reply.meter(1, 0.9);
  reply.stream({ type: 'delta', turnId: 'one', text: '後続。' });
  reply.stream({ type: 'end', turnId: 'one', text: '後続。' });
  expect(synthesize).toHaveBeenCalledTimes(1);
  expect(play).toHaveBeenLastCalledWith({ type: 'cancel' });
  expect(level).not.toHaveBeenCalled();
});

it('返事の文の間は口だけ閉じて待ち、再生位置で字幕を進め、最後に待機に戻る', () => {
  const activity = vi.fn(), speaking = vi.fn(), level = vi.fn();
  const reply = replies({ synthesize: async () => ({ audioMs: 1000 }) }, () => ({ lang: 'ja' }) as Settings,
    { play: vi.fn(), level, error: vi.fn(), speaking, activity });
  reply.stream({ type: 'start', turnId: 'one', agentId: 'test' });
  reply.stream({ type: 'delta', turnId: 'one', text: 'おはよう。いい朝ですね。' });
  expect(reply.playing).toBe(false);
  reply.meter(1, 0.6);
  reply.meter(1, 0, true);
  expect(reply.playing).toBe(true);
  expect(level).toHaveBeenLastCalledWith(0);
  reply.meter(2, 1.2);
  expect(level).toHaveBeenLastCalledWith(1);
  reply.meter(2, 0.5, false, 1);
  expect(speaking).toHaveBeenLastCalledWith('いい朝ですね。', false, 1, 'normal');
  // 返事の流れが終わり、最後の文が鳴り終わってから待機に戻る（流れの途中では戻さない）
  reply.stream({ type: 'end', turnId: 'one', text: 'おはよう。いい朝ですね。' });
  expect(activity.mock.calls).toEqual([[true]]);
  reply.meter(2, 0, true);
  expect(activity.mock.calls).toEqual([[true], [false]]);
  expect(reply.playing).toBe(false);
});

it('ホストの確定待ちが 20 秒閉じないときは、出ている文字で送る', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  const transcript = vi.fn();
  let reads = 0;
  const transcribe = vi.fn((_pcm: Buffer, _kind: string) => {
    if (reads++ === 0) return Promise.resolve({ text: '途中の文', model: 'cohere-transcribe-2.0' as const, tookMs: 5 });
    return new Promise<never>(() => {});
  });
  const mic = listen({ transcribe } as never, 'ja', { transcript, start: vi.fn(), discard: vi.fn(), error: vi.fn() });
  for (let i = 0; i < 4; i++) {
    mic.push(new Uint8Array(3200).fill(20));
    await vi.advanceTimersByTimeAsync(100);
  }
  await vi.advanceTimersByTimeAsync(400);
  expect(transcript).toHaveBeenCalledWith('途中の文', false);
  for (let i = 0; i < 10; i++) {
    mic.push(new Uint8Array(3200).fill(0));
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(transcript.mock.calls.some(([, final]) => final)).toBe(false);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(transcript).toHaveBeenLastCalledWith('途中の文', true, expect.objectContaining({ similarity: null }));
  mic.close();
});
