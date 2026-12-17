import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { editDistance, normalize, pct, scoreUtterance, summarize, words } from '../../bench/voice/metrics.mjs';
import { readWav16kMono, writeWav16kMono } from '../../bench/voice/wav.mjs';
import { buildPrompt, cleanOutput, correctText, guardCorrection, MAX_HINTS } from '../../bench/voice/correction.mjs';
import { createLlm } from '../../bench/voice/llm.mjs';

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

it('正規化は NFKC・小文字化・空白・句読点・記号の除去。許容はカタカナ→ひらがな・長音の除去もする', () => {
  expect(normalize('ＧｉｔＨｕｂ　の　Issue 13。')).toBe('githubのissue13');
  expect(normalize('イシュー13に対応したい')).toBe('イシュー13に対応したい');
  expect(normalize('イシュー13に対応したい', { loose: true })).toBe('いしゅ13に対応したい');
  expect(normalize('いしゅー13に対応したい', { loose: true })).toBe('いしゅ13に対応したい');
  expect(words('Open Issue 13, on GitHub!')).toEqual(['open', 'issue', '13', 'on', 'github']);
});

it('編集距離は文字でも語でも数えられる', () => {
  expect(editDistance(Array.from('いしゅー'), Array.from('いしゅう'))).toBe(1);
  expect(editDistance(['a', 'b', 'c'], ['a', 'x', 'c'])).toBe(1);
  expect(editDistance([], ['a'])).toBe(1);
});

it('CER は正解の文字数で割る。句読点の違いは数えず、カタカナとひらがなの違いは strict で数える', () => {
  const s = scoreUtterance('議事録を取っておいて', '議事録を取っておいて。');
  expect(s.editsStrict).toBe(0);
  expect(s.exactStrict).toBe(true);
  expect(s.exactLoose).toBe(true);

  const kana = scoreUtterance('イシュー13に対応したい', 'いしゅー13に対応したい');
  expect(kana.exactStrict).toBe(false);
  expect(kana.exactLoose).toBe(true);
  expect(kana.cerStrict).toBeGreaterThan(0);

  const issue = scoreUtterance('イシュー13に対応したい', '異臭13に対応したい。');
  expect(issue.editsStrict).toBe(4);            // イ→異・シ→臭 の置換 2 と ュ・ー の削除 2
  expect(issue.cerStrict).toBeCloseTo(4 / 12);
  expect(issue.exactStrict).toBe(false);
});

it('英語は語単位の WER も出す', () => {
  const s = scoreUtterance('Open issue thirteen on GitHub', 'Open Issue 13 on GitHub', 'en');
  expect(s.editsWords).toBe(1);
  expect(s.wer).toBeCloseTo(1 / 5);
  expect(s.exactLoose).toBe(false);
});

it('集計は正解の文字数で重み付けし、CER は日本語の行、WER は英語の行だけで出す', () => {
  const rows = [
    { ...scoreUtterance('あいうえ', 'あいうえ', 'ja'), condition: 'clean' },        // 0 / 4
    { ...scoreUtterance('あいうえおか', 'あいうえおX', 'ja'), condition: 'noise' }, // 1 / 6
    { ...scoreUtterance('open issue', 'open issue', 'en'), condition: 'clean' },
  ];
  const sum = summarize(rows);
  expect(sum.n).toBe(3);
  expect(sum.nJa).toBe(2);
  expect(sum.nEn).toBe(1);
  expect(sum.cerStrict).toBeCloseTo(1 / 10);
  expect(sum.exactLoose).toBeCloseTo(1 / 2);
  expect(sum.werEn).toBe(0);
  expect(sum.conditions.clean.n).toBe(2);
  expect(sum.conditions.clean.cerStrict).toBe(0);
  expect(sum.conditions.noise.cerStrict).toBeCloseTo(1 / 6);
  expect(pct(0.0573)).toBe('5.73%');
  expect(pct(null)).toBe('—');
});

it('WAV は 16kHz モノラル 16bit を書いてそのまま読める。ほかの形は理由を添えて失敗する', () => {
  dir = mkdtempSync(join(tmpdir(), 'albireo-bench-'));
  const path = join(dir, 'a.wav');
  const pcm = Buffer.alloc(16_000 * 2);   // 1 秒の無音
  writeWav16kMono(path, pcm);
  const wav = readWav16kMono(path);
  expect(wav.ms).toBe(1000);
  expect(wav.pcm.length).toBe(pcm.length);

  const bad = join(dir, 'bad.wav');
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'ascii'); head.write('WAVE', 8, 'ascii'); head.write('fmt ', 12, 'ascii');
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(8000, 24); head.writeUInt32LE(16000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36, 'ascii'); head.writeUInt32LE(0, 40);
  writeFileSync(bad, head);
  expect(() => readWav16kMono(bad)).toThrow(/16kHz/);
});

it('後補正のプロンプトは短い文脈とヒント（最大 30 語）と生の文だけを含む', () => {
  const p = buildPrompt({
    text: '異臭13に対応したい。', lang: 'ja',
    context: { workspace: 'albireo', screen: 'issue #13「音声認識」' },
    hints: ['Albireo', 'イシュー', ...Array.from({ length: 40 }, (_, i) => `語${i}`)],
  });
  expect(p.system).toContain('確信が持てないときは 1 文字も変えず');
  expect(p.user).toContain('いまの作業場: albireo');
  expect(p.user).toContain('【音声認識の結果】\n異臭13に対応したい。');
  expect(p.user).toContain('Albireo / イシュー');
  expect(p.user).not.toContain('語30');   // 30 語まで（Albireo とイシューで 2 語使うので 28 語まで）
  expect(p.user).toContain('語27');
  const en = buildPrompt({ text: 'Open issue 13', lang: 'en', hints: [] });
  expect(en.system).toContain('If you are not confident');
  expect(en.user).toContain('Transcript:\nOpen issue 13');
  expect(MAX_HINTS).toBe(30);
});

it('LLM の返事から直した文だけを取り出す', () => {
  expect(cleanOutput('「イシュー13に対応したい。」')).toBe('イシュー13に対応したい。');
  expect(cleanOutput('修正後: イシュー13に対応したい。')).toBe('イシュー13に対応したい。');
  expect(cleanOutput('Corrected: "Open issue 13 on GitHub."')).toBe('Open issue 13 on GitHub.');
  expect(cleanOutput('イシュー13に対応したい。\n\n※ 異臭をイシューに直しました')).toBe('イシュー13に対応したい。');
});

it('歯止め: 句読点だけの違いは同じ扱い、大きく違う返事は却下して生の文に戻す', () => {
  expect(guardCorrection('異臭13に対応したい。', '異臭13に対応したい。').reason).toBe('same');
  const ok = guardCorrection('異臭13に対応したい。', 'イシュー13に対応したい。');
  expect(ok.accepted).toBe(true);
  expect(ok.reason).toBe('changed');
  expect(ok.edits).toBe(4);
  expect(guardCorrection('異臭13に対応したい。', '全然ちがう文章に書き換えられてしまった').accepted).toBe(false);
  expect(guardCorrection('異臭13に対応したい。', '全然ちがう文章に書き換えられてしまった').reason).toBe('too-different');
  expect(guardCorrection('異臭13に対応したい。', '').reason).toBe('empty');
  expect(guardCorrection('異臭13に対応したい。', '異臭13').reason).toBe('length');
});

it('後補正は成功で文を直し、却下・時間切れ・中止では生の文のまま返す', async () => {
  const reply = (content: string) => ({ complete: async () => ({ text: content, ms: 5, usage: null }) });
  const ok = await correctText(reply('イシュー13に対応したい。'), { text: '異臭13に対応したい。', lang: 'ja' });
  expect(ok.text).toBe('イシュー13に対応したい。');
  expect(ok.changed).toBe(true);

  const same = await correctText(reply('異臭13に対応したい'), { text: '異臭13に対応したい。', lang: 'ja' });
  expect(same.text).toBe('異臭13に対応したい。');
  expect(same.changed).toBe(false);

  const rejected = await correctText(reply('全然ちがう文章に書き換えられてしまった'), { text: '異臭13に対応したい。', lang: 'ja' });
  expect(rejected.text).toBe('異臭13に対応したい。');
  expect(rejected.accepted).toBe(false);
  expect(rejected.reason).toBe('too-different');

  const timeout = await correctText({ complete: async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); } }, { text: '異臭13', lang: 'ja' });
  expect(timeout.text).toBe('異臭13');
  expect(timeout.reason).toBe('timeout');

  const aborted = await correctText({ complete: async () => { throw Object.assign(new Error('a'), { name: 'AbortError' }); } }, { text: '異臭13', lang: 'ja' });
  expect(aborted.reason).toBe('aborted');
});

it('LLM クライアントは OpenAI 互換の応答を読み、遅い応答は時間切れにする', async () => {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      const json = JSON.parse(body);
      const slow = body.includes('SLOW');
      const reply = () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          choices: [{ message: { content: 'イシュー13に対応したい。' } }],
          usage: { prompt_tokens: 100, completion_tokens: 12 },
        }));
      };
      if (slow) setTimeout(reply, 200); else reply();
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  try {
    const llm = createLlm({ baseUrl: `http://127.0.0.1:${port}/v1`, model: 'test', apiKey: 'k', timeoutMs: 1000 });
    const res = await llm.complete({ system: 's', user: 'u' });
    expect(res.text).toBe('イシュー13に対応したい。');
    expect(res.usage).toEqual({ prompt_tokens: 100, completion_tokens: 12 });

    const slowLlm = createLlm({ baseUrl: `http://127.0.0.1:${port}/v1`, model: 'test', apiKey: 'k', timeoutMs: 50 });
    const slow = await correctText(slowLlm, { text: '異臭13 SLOW', lang: 'ja' });
    expect(slow.reason).toBe('timeout');
    expect(slow.text).toBe('異臭13 SLOW');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
