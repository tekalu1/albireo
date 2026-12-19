import { afterEach, expect, it, vi } from 'vitest';
import { JUDGE_TIMEOUT_MS } from '@shared/execution-limits';
import { judgeVoiceEnd, VOICE_END_MODEL, VOICE_END_QUESTION } from '../../../src/main/voice/end-decision';
import { listen } from '../../../src/main/voice/listening';

afterEach(() => { vi.useRealTimers(); });

function decisionResponse(noul: number): Response {
  return Response.json({ answers: { done: { type: 'noul', noul } } });
}

it('言い終わったかを実験と同じモデル・問い・選択肢で聞き、0.5 以上を言い切りと読む', async () => {
  const fetchMock = vi.fn<typeof fetch>(async () => decisionResponse(0.83));
  await expect(judgeVoiceEnd('こんにちは。', 'test-key', undefined, fetchMock as unknown as typeof fetch)).resolves.toBe(true);
  expect(fetchMock).toHaveBeenCalledWith('https://openrouter.ai/api/alpha/decisions', expect.objectContaining({
    method: 'POST', redirect: 'error',
    headers: { Authorization: 'Bearer test-key', 'Content-Type': 'application/json' },
  }));
  const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
  expect(body).toEqual({
    model: VOICE_END_MODEL,
    state: [{ type: 'text', text: 'こんにちは。' }],
    questions: { done: { type: 'noul', instructions: VOICE_END_QUESTION, criteria: { true: 'Yes', false: 'No' } } },
  });
  expect(VOICE_END_MODEL).toBe('cloudflare/clef-omni');
  expect(VOICE_END_QUESTION).toBe('発話が完結し、続きを待たずに送れるか？');

  for (const [noul, complete] of [[0.49, false], [0.5, true], [1.2, false], [Number.NaN, false]] as const) {
    fetchMock.mockResolvedValueOnce(decisionResponse(noul));
    await expect(judgeVoiceEnd('こんにちは。', 'test-key', undefined, fetchMock as unknown as typeof fetch)).resolves.toBe(complete);
  }
});

it('鍵が無ければ決定モデルを呼ばず、通信エラーでも従来の待ちに戻る', async () => {
  const fetchMock = vi.fn<typeof fetch>(async () => decisionResponse(1));
  await expect(judgeVoiceEnd('こんにちは。', undefined, undefined, fetchMock as unknown as typeof fetch)).resolves.toBe(false);
  expect(fetchMock).not.toHaveBeenCalled();

  fetchMock.mockRejectedValueOnce(new Error('network'));
  await expect(judgeVoiceEnd('こんにちは。', 'test-key', undefined, fetchMock as unknown as typeof fetch)).resolves.toBe(false);
  fetchMock.mockResolvedValueOnce(new Response('', { status: 500 }));
  await expect(judgeVoiceEnd('こんにちは。', 'test-key', undefined, fetchMock as unknown as typeof fetch)).resolves.toBe(false);
});

it('決定モデルが時間内に返らなくても false で従来の待ちに戻る', async () => {
  vi.useFakeTimers();
  const fetchMock = vi.fn<typeof fetch>().mockImplementation((_url, init) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('timeout', 'TimeoutError')));
  }));
  const result = judgeVoiceEnd('こんにちは。', 'test-key', undefined, fetchMock as unknown as typeof fetch);
  await vi.advanceTimersByTimeAsync(JUDGE_TIMEOUT_MS);
  await expect(result).resolves.toBe(false);
});

type Judge = (text: string, key: string, signal: AbortSignal) => Promise<boolean>;

async function measuredFinalAt(decision: { key?: string; judge: Judge }) {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  let finalAt = -1;
  const transcript = vi.fn((_text: string, final: boolean) => { if (final) finalAt = Date.now(); });
  const mic = listen({
    transcribe: async () => ({ text: 'こんにちは。', model: 'cohere-transcribe-2.0' as const, tookMs: 5 }),
  }, 'ja', { transcript, start: vi.fn(), discard: vi.fn(), error: vi.fn() }, decision);
  for (let i = 0; i < 9; i++) {
    mic.push(new Uint8Array(3200).fill(i < 4 ? 20 : 0));
    await vi.advanceTimersByTimeAsync(100);
  }
  for (let i = 0; i < 20 && finalAt < 0; i++) await vi.advanceTimersByTimeAsync(100);
  mic.close();
  return { finalAt, judge: decision.judge };
}

it('言い終わったと判定されたら、決まった待ち時間より早く AI に渡す', async () => {
  const complete = await measuredFinalAt({ key: 'test-key', judge: vi.fn(async () => true) });
  const normal = await measuredFinalAt({ key: 'test-key', judge: vi.fn(async () => false) });
  expect(complete.judge).toHaveBeenCalledWith('こんにちは。', 'test-key', expect.any(AbortSignal));
  expect(complete.finalAt).toBeGreaterThan(0);
  expect(normal.finalAt).toBeGreaterThan(0);
  expect(complete.finalAt).toBeLessThan(normal.finalAt);
});

it('まだ続くと判定されたら、今の決まった待ち時間で AI に渡す', async () => {
  const negative = await measuredFinalAt({ key: 'test-key', judge: vi.fn(async () => false) });
  const fallback = await measuredFinalAt({ key: undefined, judge: vi.fn(async () => true) });
  expect(negative.finalAt).toBe(fallback.finalAt);
});

it('判定を待っている間に話し始めたら、その判定では早送りしない', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  let finalAt = -1;
  let resolveJudge: ((complete: boolean) => void) | undefined;
  const transcript = vi.fn((_text: string, final: boolean) => { if (final) finalAt = Date.now(); });
  const judge = vi.fn(() => new Promise<boolean>(resolve => { resolveJudge = resolve; }));
  const mic = listen({
    transcribe: async () => ({ text: 'こんにちは。', model: 'cohere-transcribe-2.0' as const, tookMs: 5 }),
  }, 'ja', { transcript, start: vi.fn(), discard: vi.fn(), error: vi.fn() }, { key: 'test-key', judge });
  for (let i = 0; i < 9; i++) {
    mic.push(new Uint8Array(3200).fill(i < 4 ? 20 : 0));
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(judge).toHaveBeenCalledOnce();

  for (let i = 0; i < 5; i++) {
    mic.push(new Uint8Array(3200).fill(i < 2 ? 20 : 0));
    await vi.advanceTimersByTimeAsync(100);
  }
  resolveJudge?.(true);
  await vi.advanceTimersByTimeAsync(100);
  expect(finalAt).toBe(-1);
  mic.close();
});

it('鍵無し・判定エラー・判定が返らないときも、声の受け付けと決まった待ち時間を変えない', async () => {
  const missingKeyJudge = vi.fn(async () => true);
  const missingKey = await measuredFinalAt({ key: undefined, judge: missingKeyJudge });
  expect(missingKeyJudge).not.toHaveBeenCalled();

  const failed = await measuredFinalAt({ key: 'test-key', judge: vi.fn(async () => { throw new Error('network'); }) });
  const pending = await measuredFinalAt({ key: 'test-key', judge: vi.fn(() => new Promise<boolean>(() => {})) });
  expect(failed.finalAt).toBe(missingKey.finalAt);
  expect(pending.finalAt).toBe(missingKey.finalAt);
});
