import { afterEach, expect, it, vi } from 'vitest';
import { listen, type SpeakerGate } from '../../../src/main/voice/listening';
import {
  ACCEPT_SIMILARITY, averageVoice, blendVoice, createSpeechTimeline, decodeProfile, encodeProfile, isStopWord, judgeSpeaker,
  shouldUpdate, similarity, unitVector,
} from '../../../src/main/voice/self-voice';
import type { SpeechDetector } from '../../../src/main/voice/vad';

afterEach(() => { vi.useRealTimers(); });

const DIM = 192;
const vector = (seed: number) => unitVector(Array.from({ length: DIM }, (_, i) => Math.sin(i * 0.37 + seed) + (i % 7) * 0.01 * seed));

it('人の声の表は、見終えた範囲に声があったか・無かったか・まだ分からないかを返す', () => {
  const t = createSpeechTimeline();
  expect(t.speechIn(0, 100)).toBeNull();
  t.record(0, 85, false);
  t.record(85, 170, true);
  t.record(170, 255, false);
  expect(t.speechIn(0, 85)).toBe(false);
  expect(t.speechIn(0, 255)).toBe(true);
  expect(t.speechIn(200, 400)).toBeNull();   // まだ見終えていない
  const late = createSpeechTimeline();
  late.record(500, 585, false);
  expect(late.speechIn(300, 585)).toBeNull();   // 見始める前の音を含む（VAD が遅れて使えるようになった）
});

it('覚えた声は 1 本の単位ベクトルで、保存の形は 1 KB 未満。戻すと元とほぼ同じ向き', () => {
  const e = averageVoice([vector(1), vector(1.1), vector(0.9)])!;
  expect(Math.hypot(...e)).toBeCloseTo(1, 5);
  const text = encodeProfile({ v: 1, model: 'm', e, n: 3, at: 1, up: 2 });
  expect(Buffer.byteLength(text)).toBeLessThan(1024);
  expect(text).not.toMatch(/pcm|wav|audio/i);
  const back = decodeProfile(text, 'm', DIM)!;
  expect(similarity(back.e, e)).toBeGreaterThan(0.9999);
  expect(back).toMatchObject({ n: 3, at: 1, up: 2 });
  expect(decodeProfile(text, 'other-model', DIM)).toBeNull();
  expect(decodeProfile(text, 'm', 256)).toBeNull();
  expect(decodeProfile('壊れた', 'm', DIM)).toBeNull();
});

it('合わせ直しは移動平均で少しだけ寄せ、長さ 1 に戻す。何度合わせ直しても形の大きさは変わらない', () => {
  const base = vector(1), next = vector(2);
  const blended = blendVoice(base, next, 0.08);
  expect(Math.hypot(...blended)).toBeCloseTo(1, 5);
  expect(similarity(blended, base)).toBeGreaterThan(similarity(blended, next));
  expect(similarity(blended, next)).toBeGreaterThan(similarity(base, next));
  let e = base;
  for (let i = 0; i < 500; i++) e = blendVoice(e, vector(1 + (i % 3) * 0.05));
  const size = Buffer.byteLength(encodeProfile({ v: 1, model: 'm', e, n: 500, at: 1, up: 2 }));
  expect(size).toBeLessThan(1024);
});

it('合わせ直すのは、似ていて（0.55 以上）1.5 秒以上の声がある発話だけ', () => {
  expect(shouldUpdate(0.6, 1600)).toBe(true);
  expect(shouldUpdate(0.5, 3000)).toBe(false);
  expect(shouldUpdate(0.8, 1200)).toBe(false);
  expect(shouldUpdate(null, 3000)).toBe(false);
});

it('聞くか聞き流すかの決まり', () => {
  const base = { registered: true, similarity: 0.2, voicedMs: 2000, context: false, stopWhileSpeaking: false };
  // 覚えていない・照合できないときは誰の声でも聞く
  expect(judgeSpeaker({ ...base, registered: false })).toBe('accept');
  expect(judgeSpeaker({ ...base, similarity: null })).toBe('accept');
  // 似ていれば聞く。似ていない長い発話は聞き流す（会話の続きでも）
  expect(judgeSpeaker({ ...base, similarity: ACCEPT_SIMILARITY })).toBe('accept');
  expect(judgeSpeaker(base)).toBe('reject');
  expect(judgeSpeaker({ ...base, context: true })).toBe('reject');
  // 1 秒未満の短い発話は、会話の続きか、読み上げ中の停止の言葉なら聞く
  expect(judgeSpeaker({ ...base, voicedMs: 600, context: true })).toBe('accept');
  expect(judgeSpeaker({ ...base, voicedMs: 600, stopWhileSpeaking: true })).toBe('accept');
  expect(judgeSpeaker({ ...base, voicedMs: 600 })).toBe('reject');
});

it.each(['止めて', '止めてください', 'ちょっと待って。', '待ってください', 'ストップ', '静かに', 'もういいよ', 'Stop.', 'wait', 'Hold on', 'be quiet'])(
  '読み上げを止める言葉と判定する (%s)', text => { expect(isStopWord(text)).toBe(true); });

it.each(['止めてから保存して', '待ってる間に調べて', 'ストップウォッチを出して', 'stop the music and open mail', ''])(
  '頼みの文は停止の言葉にしない (%s)', text => { expect(isStopWord(text)).toBe(false); });

// ---- 聞き取りへの組み込み -----------------------------------------------------------------------

/** 入れた音の大きさで声かどうかを決める、試験用の VAD（speech が true の間に入れた音だけを声とする） */
function fakeDetector(state: { speech: boolean }) {
  return (onDetect: (end: number, on: boolean) => void): SpeechDetector => {
    const timeline = createSpeechTimeline();
    return {
      available: true,
      push(_frame, start, end) { timeline.record(start, end, state.speech); onDetect(end, state.speech); },
      speechIn: (start, end) => timeline.speechIn(start, end),
      close() {},
    };
  };
}

const frame = (loud: boolean) => new Uint8Array(3200).fill(loud ? 20 : 0);   // 100ms

async function feed(mic: ReturnType<typeof listen>, voiced: number, silent: number) {
  for (let i = 0; i < voiced + silent; i++) {
    mic.push(frame(i < voiced));
    await vi.advanceTimersByTimeAsync(100);
  }
}

function setup(options: { speech: boolean; gate?: SpeakerGate }) {
  vi.useFakeTimers();
  const state = { speech: options.speech };
  const callbacks = { hold: vi.fn(), start: vi.fn(), discard: vi.fn(), error: vi.fn(), transcript: vi.fn() };
  const mic = listen({ transcribe: async () => ({ text: 'ゴホン', model: 'cohere-transcribe-2.0' as const, tookMs: 5 }) }, 'ja',
    callbacks, {}, { detector: fakeDetector(state), speaker: options.gate });
  return { mic, state, ...callbacks };
}

it('音は大きくても人の声でなければ（咳・物音）、読み上げを止めず、画面も反応させず、文字になっても送らない', async () => {
  const { mic, hold, start, transcript, discard } = setup({ speech: false });
  await feed(mic, 4, 8);
  await vi.advanceTimersByTimeAsync(2000);
  expect(hold).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
  expect(transcript).not.toHaveBeenCalled();
  expect(discard).toHaveBeenCalled();
  mic.close();
});

it('人の声なら読み上げを一時停止し、声を覚えていなければそのまま聞いて送る', async () => {
  const { mic, hold, start, transcript } = setup({ speech: true });
  await feed(mic, 4, 8);
  await vi.advanceTimersByTimeAsync(2000);
  expect(hold).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledOnce();
  expect(transcript).toHaveBeenLastCalledWith('ゴホン', true, expect.objectContaining({ similarity: null, embedding: null }));
  mic.close();
});

it('声を覚えていて、ほかの人の声なら、読み上げは一時停止するが画面も途中の字幕も出さず、似かたを付けて渡す', async () => {
  const score = vi.fn(async () => ({ similarity: 0.1, embedding: vector(3) }));
  const { mic, hold, start, transcript } = setup({ speech: true, gate: { registered: () => true, score } });
  await feed(mic, 14, 8);
  await vi.advanceTimersByTimeAsync(2000);
  expect(hold).toHaveBeenCalledOnce();
  expect(start).not.toHaveBeenCalled();
  expect(transcript.mock.calls.some(([, final]) => !final)).toBe(false);
  expect(transcript).toHaveBeenLastCalledWith('ゴホン', true, expect.objectContaining({ similarity: 0.1, early: false }));
  expect(score).toHaveBeenCalled();
  mic.close();
});

it('声を覚えていて本人の声なら、1 秒たまった所で確かめて、確定を待たずに画面を反応させる', async () => {
  const me = vector(1);
  const score = vi.fn(async () => ({ similarity: 0.9, embedding: me }));
  const { mic, start, transcript } = setup({ speech: true, gate: { registered: () => true, score } });
  await feed(mic, 9, 0);
  expect(start).not.toHaveBeenCalled();
  await feed(mic, 3, 0);
  expect(start).toHaveBeenCalledOnce();
  await feed(mic, 0, 8);
  await vi.advanceTimersByTimeAsync(2000);
  expect(transcript).toHaveBeenLastCalledWith('ゴホン', true, expect.objectContaining({ similarity: 0.9, early: true, embedding: me }));
  mic.close();
});

it('照合できなかったとき（部品が使えない）は、誰の声でも聞く側に倒す', async () => {
  const { mic, transcript } = setup({ speech: true, gate: { registered: () => true, score: async () => null } });
  await feed(mic, 14, 8);
  await vi.advanceTimersByTimeAsync(2000);
  const voice = transcript.mock.calls.at(-1)![2];
  expect(voice.similarity).toBeNull();
  expect(judgeSpeaker({ registered: true, similarity: voice.similarity, voicedMs: voice.voicedMs, context: false, stopWhileSpeaking: false })).toBe('accept');
  mic.close();
});
