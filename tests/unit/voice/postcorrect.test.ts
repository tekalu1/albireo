import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildPrompt, correctText } from '../../../src/main/voice/correction.mjs';
import { createCorrector } from '../../../src/main/voice/corrector.mjs';
import { listen } from '../../../src/main/voice/listening';

afterEach(() => { vi.useRealTimers(); });

describe('後補正（LLM に 1 回見せて直す）', () => {
  it('プロンプトに短い文脈・ヒント・認識結果を入れ、確信が無ければ変えない指示を付ける', () => {
    const p = buildPrompt({ text: '異臭13', lang: 'ja', hints: ['イシュー', 'GitHub'], context: { workspace: 'albireo' } });
    expect(p.system).toContain('確信が持てないときは 1 文字も変えず');
    expect(p.user).toContain('いまの作業場: albireo');
    expect(p.user).toContain('イシュー / GitHub');
    expect(p.user).toContain('【音声認識の結果】\n異臭13');
  });

  it('LLM の返事から直した文を取り出し、歯止めに通す（変えすぎ・時間切れは生の文のまま）', async () => {
    const llm = { complete: vi.fn(async () => ({ text: '「イシュー13に対応したい。」', ms: 120 })) };
    const r = await correctText(llm, { text: '異臭13に対応したい。', lang: 'ja', hints: ['イシュー'] });
    expect(r.text).toBe('イシュー13に対応したい。');
    expect(r.changed).toBe(true);
    expect(r.reason).toBe('changed');

    const tooDifferent = { complete: async () => ({ text: 'まったく別の文に書き換えました', ms: 10 }) };
    const r2 = await correctText(tooDifferent, { text: '異臭13', lang: 'ja' });
    expect(r2.text).toBe('異臭13');
    expect(r2.reason).toBe('too-different');

    const failing = { complete: async () => { throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); } };
    const r3 = await correctText(failing, { text: '異臭13', lang: 'ja' });
    expect(r3.text).toBe('異臭13');
    expect(r3.reason).toBe('timeout');
  });
});

describe('先読みつきの後補正（createCorrector）', () => {
  it('無音が続いたら途中結果を先に直し、確定文が同じならその結果を使う', async () => {
    const correct = vi.fn(async (text: string) => ({ text: text.replace('異臭', 'イシュー') }));
    const c = createCorrector({ correct, afterMs: 350 });
    c.partial(1, '異臭13に対応したい。');
    c.silence(200);
    expect(correct).not.toHaveBeenCalled();
    c.silence(150);
    expect(correct).toHaveBeenCalledTimes(1);
    expect(correct.mock.calls[0][0]).toBe('異臭13に対応したい。');
    await expect(c.final(1, '異臭13に対応したい。')).resolves.toBe('イシュー13に対応したい。');
    expect(correct).toHaveBeenCalledTimes(1);
    expect(c.stats).toEqual({ fired: 1, wasted: 0, reused: 1, direct: 0 });
  });

  it('声が戻ったら先読みを中止し、確定後にもう一度呼ぶ', async () => {
    let aborted = false;
    const correct = vi.fn((text: string, { signal }: { signal?: AbortSignal } = {}) => new Promise<{ text: string }>((resolve, reject) => {
      signal?.addEventListener('abort', () => { aborted = true; reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); });
      if (!signal) resolve({ text: 'イシュー13に対応したい。' });
    }));
    const c = createCorrector({ correct, afterMs: 350 });
    c.partial(1, '異臭13に対応したい。');
    c.silence(350);
    expect(c.stats.fired).toBe(1);
    c.voice();
    expect(aborted).toBe(true);
    expect(c.stats.wasted).toBe(1);
    await expect(c.final(1, '異臭13に対応したい。')).resolves.toBe('イシュー13に対応したい。');
    expect(c.stats).toEqual({ fired: 1, wasted: 1, reused: 0, direct: 1 });
  });

  it('途中結果が変わったら先読みをやり直し、失敗したら生の文のまま返す', async () => {
    const correct = vi.fn(async () => { throw new Error('down'); });
    const c = createCorrector({ correct, afterMs: 350 });
    c.partial(1, '異臭');
    c.silence(350);
    expect(correct).toHaveBeenCalledTimes(1);
    c.partial(1, '異臭13');
    expect(c.stats.wasted).toBe(1);
    expect(correct).toHaveBeenCalledTimes(2);
    await expect(c.final(1, '異臭13')).resolves.toBe('異臭13');
  });
});

describe('聞き取り（listen）と後補正', () => {
  it('確定文を後補正してから送り、待つ間は途中の文を確定として送らない', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const transcript = vi.fn();
    let resolveSpec!: (v: { text: string }) => void;
    const correct = vi.fn((_text: string, _opts?: { signal?: AbortSignal }) => new Promise<{ text: string }>(r => { resolveSpec = r; }));
    const corrector = createCorrector({ correct, afterMs: 350 });
    const mic = listen(
      { transcribe: async () => ({ text: '異臭13に対応したい。', model: 'cohere-transcribe-2.0' as const, tookMs: 5 }) },
      'ja',
      { transcript, start: vi.fn(), discard: vi.fn(), error: vi.fn() },
      { corrector },
    );
    const feed = async (voiced: number, silent: number) => {
      for (let i = 0; i < voiced + silent; i++) {
        mic.push(new Uint8Array(3200).fill(i < voiced ? 20 : 0));
        await vi.advanceTimersByTimeAsync(100);
      }
    };
    await feed(4, 4);   // 声 400ms（途中結果が出る）→ 無音 400ms（先読みが発火）
    expect(correct).toHaveBeenCalledTimes(1);
    expect(correct.mock.calls[0][0]).toBe('異臭13に対応したい。');
    await feed(0, 1);   // 無音 500ms で区切り → 確定（先読みと同じ文なので再利用）
    // 後補正の返事を待つ間は、待ち時間が過ぎても生の文を確定として送らない
    await vi.advanceTimersByTimeAsync(3000);
    expect(transcript.mock.calls.some(([, final]) => final)).toBe(false);
    resolveSpec({ text: 'イシュー13に対応したい。' });
    await vi.advanceTimersByTimeAsync(200);
    expect(corrector.stats.reused).toBe(1);
    expect(transcript).toHaveBeenLastCalledWith('イシュー13に対応したい。', true);
    mic.close();
  });

  it('後補正が無いときは、これまでどおり確定をすぐ渡す', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const transcript = vi.fn();
    const mic = listen(
      { transcribe: async () => ({ text: 'こんにちは。', model: 'cohere-transcribe-2.0' as const, tookMs: 5 }) },
      'ja',
      { transcript, start: vi.fn(), discard: vi.fn(), error: vi.fn() },
    );
    for (let i = 0; i < 10; i++) {
      mic.push(new Uint8Array(3200).fill(i < 4 ? 20 : 0));
      await vi.advanceTimersByTimeAsync(100);
    }
    await vi.advanceTimersByTimeAsync(750);
    expect(transcript).toHaveBeenLastCalledWith('こんにちは。', true);
    mic.close();
  });
});
