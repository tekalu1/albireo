import { afterEach, expect, it, vi } from 'vitest';
import { createSendGate } from '../../../src/renderer/voice/send-gate.mjs';
import { listen } from '../../../src/main/voice/listening';

afterEach(() => { vi.useRealTimers(); });

function input(sentences: string[], lang: 'en' | 'ja', fast: boolean, working: boolean) {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const finals: string[] = [];
  const transcribe = async (_pcm: Buffer, kind: string) => ({
    text: kind === 'final' ? sentences.shift() ?? '' : '',
    model: 'cohere-transcribe-2.0' as const,
    tookMs: 5,
  });
  const mic = listen({ transcribe }, lang, {
    transcript(text, final) { if (final) finals.push(text); },
    start: vi.fn(), discard: vi.fn(), error: vi.fn(),
  }, { working: () => working, key: fast ? 'test-key' : undefined, judge: async () => true });

  async function speak(silentFrames: number) {
    // 100ms の音を4枚、その後に無音を送る。500ms の無音で文字起こしが確定する。
    for (let i = 0; i < 4 + silentFrames; i++) {
      mic.push(new Uint8Array(3200).fill(i < 4 ? 20 : 0));
      await vi.advanceTimersByTimeAsync(100);
    }
  }
  return { mic, speak, finals };
}

it('800ms の間の後、音量の小さい語頭を人の声と判定したら次の文を待つ', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const finals: string[] = [];
  const texts = ['Draft an email.', 'Leave it as a draft.'];
  const gate = createSendGate();
  let speechFrames = 0;
  const mic = listen({
    transcribe: async (_, kind) => ({ text: kind === 'final' ? texts.shift() ?? '' : '', model: 'cohere-transcribe-2.0', tookMs: 5 }),
  }, 'en', {
    transcript(text, final) { if (final) finals.push(text); },
    start: vi.fn(), discard: vi.fn(), error: vi.fn(),
  }, {}, {
    detector: detect => ({
      available: true, speechIn: () => true, close: vi.fn(),
      push(frame, _start, end) {
        // 人の声の判定に200ms必要。弱い語頭の最初の1枚ではまだ分からない。
        speechFrames = frame[0] ? speechFrames + 1 : 0;
        const on = speechFrames >= 2;
        setTimeout(() => detect(end, on), 10);
      },
    }),
  });
  async function feed(frames: number, level: number) {
    for (let i = 0; i < frames; i++) {
      const pcm = new Uint8Array(3200).fill(level);
      for (const data of gate.push({ pcm: pcm.buffer, rms: level / 128, ms: 100 })) mic.push(new Uint8Array(data));
      await vi.advanceTimersByTimeAsync(100);
    }
  }
  await feed(4, 20);
  await feed(8, 0);
  await feed(4, 1);
  await feed(4, 20);
  await feed(18, 0);
  expect(finals).toEqual(['Draft an email. Leave it as a draft.']);
  mic.close();
});

it('1.5秒空いた英語の2文は別々に確定する', async () => {
  const first = 'Draft an email.';
  const second = 'Leave it as a draft.';
  const { mic, finals, speak } = input([first, second], 'en', true, false);
  await speak(15);
  expect(finals).toEqual([first]);
  await speak(13);
  expect(finals).toEqual([first, second]);
  mic.close();
});

it.each([
  { fast: true, gap: 7 },
  { fast: false, gap: 9 },
])('英語の2文をまとめて送る（言い切り判定 $fast、無音 $gap 枚）', async ({ fast, gap }) => {
  const first = 'Draft an email to the team with this table.';
  const second = 'Leave it as a draft.';
  const { mic, finals, speak } = input([first, second], 'en', fast, false);
  await speak(gap);
  expect(finals).toEqual([]);
  await speak(13);
  expect(finals).toEqual([first + ' ' + second]);
  mic.close();
});

it('作業中は日本語でも続きを待ち、次の停止指示は従来の文末待ちで送る', async () => {
  const { mic, finals, speak } = input(['保存して。', '閉じて。', '止めて。'], 'ja', false, true);
  await speak(9);
  await speak(13);
  await speak(7);
  expect(finals).toEqual(['保存して。閉じて。', '止めて。']);
  mic.close();
});
