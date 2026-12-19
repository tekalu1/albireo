import { expect, it } from 'vitest';
import { createSilence, SILENT_EN, SILENT_JA, SILENT_MARK, silentFor } from '../../../src/main/agents/silence';

function run(...steps: (string | 'reset' | 'flush')[]) {
  const out: string[] = [];
  const silence = createSilence(text => out.push(text));
  for (const step of steps) {
    if (step === 'reset') silence.reset();
    else if (step === 'flush') silence.flush();
    else silence.push(step);
  }
  return out;
}

it('頭が印だけの返事は流さない（細切れでも）', () => {
  expect(run(SILENT_MARK)).toEqual([]);
  expect(run('[[no', '-rep', 'ly]]', 'flush')).toEqual([]);
  expect(run('  ', '[[no-reply]]', '余計', 'flush')).toEqual([]);
});

it('印ではない返事は、印の頭と同じ間だけ待って、そのまま流す', () => {
  expect(run('はい')).toEqual(['はい']);
  expect(run('[', '[メモ', ']]')).toEqual(['[[メモ', ']]']);
  expect(run('[[', 'flush')).toEqual(['[[']);
});

it('道具の呼び出しで区切り、次の区切りを判定し直す', () => {
  expect(run('[[no-reply]]', 'reset', '終わりました')).toEqual(['終わりました']);
  expect(run('お待ちを', 'reset', '[[no-reply]]')).toEqual(['お待ちを']);
});

it('指示は印を示し、日本語の指示も同じ印を使う', () => {
  expect(SILENT_EN).toContain(SILENT_MARK);
  expect(SILENT_JA).toContain(SILENT_MARK);
});

it('黙る指示は言語で選ぶ', () => {
  expect(silentFor('ja')).toBe(SILENT_JA);
  expect(silentFor('en')).toBe(SILENT_EN);
});

it('作業や画面の指摘（絵の大きさが違うみたい）は、黙らず直す頼みだと指示に書いてある', () => {
  expect(SILENT_EN).toContain('the picture size looks wrong');
  expect(SILENT_EN).toContain('do not stay silent');
  expect(SILENT_JA).toContain('絵の大きさが違うみたい');
  expect(SILENT_JA).toContain('黙らず直す');
});
