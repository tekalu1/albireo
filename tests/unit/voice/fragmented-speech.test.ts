import { afterEach, expect, it, vi } from 'vitest';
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
