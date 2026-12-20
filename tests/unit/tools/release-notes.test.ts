// scripts/release-notes.mjs（リリースノートの原稿の検査・集約・Release の本文と添付）と tools/lint-release-notes.mjs（書き忘れの検査）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  aggregate, bundleJson, cli, compareVersions, isDependencyOnlyChange, isShippingPath, macState, readFragments, readReleases,
  releaseBody, validateFragment, validateRelease,
} from '../../../scripts/release-notes.mjs';
import { lint, parseArgs, rangeErrors } from '../../../tools/lint-release-notes.mjs';

const item = (ja = '速くなりました。', en = 'Faster.') => ({ ja, en });
const frag = (o: unknown) => JSON.stringify(o);
const visible = {
  version: '0.1.5', date: '2026-12-17', title: { ja: '速くしました', en: 'Faster' },
  sections: [{ kind: 'new', items: [item('話せるようになりました。', 'You can talk.')] }, { kind: 'fix', items: [item('止まるのを直しました。', 'Fixed a hang.')] }],
};

let root = '';
const put = (rel: string, text: string) => {
  const p = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'albireo-notes-')); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

describe('断片の形', () => {
  const ok = (o: unknown, name = 'releases/unreleased/x.json') => validateFragment(name, frag(o));
  it('通る形', () => {
    expect(ok({ kind: 'better', items: [item()] })).toEqual([]);
    expect(ok({ visible: false })).toEqual([]);
    expect(ok({ kind: 'fix', items: [item(), item('二つ目。', 'Two.'), item('三つ目。', 'Three.')] })).toEqual([]);
  });
  it('止める形', () => {
    expect(ok({ kind: 'better', items: [item()] }, 'releases/unreleased/Faster.json').join()).toContain('ファイル名');
    expect(validateFragment('releases/unreleased/x.json', '{').join()).toContain('JSON として読めない');
    expect(ok({ visible: false, kind: 'better' }).join()).toContain('visible だけ');
    expect(ok({ kind: 'feature', items: [item()] }).join()).toContain('kind は');
    expect(ok({ kind: 'better', items: [] }).join()).toContain('1〜3 項目');
    expect(ok({ kind: 'better', items: [item(), item(), item(), item()] }).join()).toContain('1〜3 項目');
    expect(ok({ kind: 'better', items: [{ ja: '日本語だけ。' }] }).join()).toContain('.en: 空でない文');
    expect(ok({ kind: 'better', items: [item('句点が無い', 'x')] }).join()).toContain('「。」で終える');
    expect(ok({ kind: 'better', items: [item('一行目。\n二行目。', 'x')] }).join()).toContain('1 行にする');
    expect(ok({ kind: 'better', items: [item(`${'あ'.repeat(90)}。`, 'x')] }).join()).toContain('90 字以内');
    expect(ok({ kind: 'better', items: [item('feat: 速くしました。', 'x')] }).join()).toContain('コミットの頭');
    expect(ok({ kind: 'better', items: [item('`update` を直しました。', 'x')] }).join()).toContain('バッククォート');
    expect(ok({ kind: 'better', items: [item('src/main を直しました。', 'x')] }).join()).toContain('リポジトリのパス');
    expect(ok({ kind: 'better', items: [item('#96 を直しました。', 'x')] }).join()).toContain('PR・Issue の番号');
    expect(ok({ kind: 'better', items: [item('IPC を直しました。', 'x')] }).join()).toContain('開発の言葉');
    expect(ok({ kind: 'better', items: [item('設定をリファクタしました。', 'x')] }).join()).toContain('開発の言葉');
  });
});

describe('版の原稿の形', () => {
  const ok = (o: unknown, name = `releases/${(o as { version: string }).version}.json`) => validateRelease(name, frag(o));
  it('通る形', () => {
    expect(ok(visible)).toEqual([]);
    expect(ok({ version: '0.1.3', date: '2026-12-17', visible: false })).toEqual([]);
  });
  it('止める形', () => {
    expect(ok(visible, 'releases/0.1.6.json').join()).toContain('0.1.5.json にする');
    expect(ok({ ...visible, date: '12/17' }).join()).toContain('YYYY-MM-DD');
    expect(ok({ ...visible, title: { ja: '速くしました。', en: 'Faster' } }).join()).toContain('題は「。」で終えない');
    expect(ok({ ...visible, title: undefined }).join()).toContain('title');
    expect(ok({ ...visible, sections: [] }).join()).toContain('sections を 1 つ以上');
    expect(ok({ ...visible, sections: [visible.sections[1], visible.sections[0]] }).join()).toContain('順に並べる');
    expect(ok({ ...visible, sections: [visible.sections[0], visible.sections[0]] }).join()).toContain('1 つにまとめる');
    expect(ok({ version: '0.1.3', date: '2026-12-17', visible: false, title: visible.title }).join()).toContain('version・date・visible だけ');
  });
});

describe('集める・読む', () => {
  it('種類の順にまとめ、同じ項目は 1 つにし、見えない断片は飛ばす', () => {
    const r = aggregate({
      version: '0.1.20', date: '2026-12-20', title: { ja: '題', en: 'Title' },
      fragments: [
        { kind: 'fix', items: [item('直しました。', 'Fixed.')] },
        { visible: false },
        { kind: 'notice', items: [item('先に読む。', 'Read first.')] },
        { kind: 'fix', items: [item('直しました。', 'Fixed.'), item('もう一つ。', 'Another.')] },
      ],
    });
    expect(r).toEqual({
      version: '0.1.20', date: '2026-12-20', title: { ja: '題', en: 'Title' },
      sections: [
        { kind: 'notice', items: [item('先に読む。', 'Read first.')] },
        { kind: 'fix', items: [item('直しました。', 'Fixed.'), item('もう一つ。', 'Another.')] },
      ],
    });
    expect(aggregate({ version: '0.1.20', date: '2026-12-20', fragments: [{ visible: false }] })).toEqual({ version: '0.1.20', date: '2026-12-20', visible: false });
  });
  it('断片と版の原稿を読む（崩れたものは誤りに出す。版は新しい順）', () => {
    put('releases/unreleased/a.json', frag({ kind: 'better', items: [item()] }));
    put('releases/unreleased/b.md', '# old');
    put('releases/0.1.9.json', frag({ ...visible, version: '0.1.9' }));
    put('releases/0.1.10.json', frag({ version: '0.1.10', date: '2026-12-18', visible: false }));
    const f = readFragments(root);
    expect(f.fragments.map((x) => x.file)).toEqual(['releases/unreleased/a.json']);
    expect(f.errors.join()).toContain('b.md: 断片は *.json だけ');
    expect(readReleases(root).releases.map((r) => r.version)).toEqual(['0.1.10', '0.1.9']);
    expect(compareVersions('0.1.10', '0.1.9')).toBeGreaterThan(0);
    expect(compareVersions('0.2.0-beta.1', '0.2.0')).toBeLessThan(0);
  });
});

describe('Release の本文と添付', () => {
  it('日本語 → English → 署名の 1 行', () => {
    expect(releaseBody(visible, { mac: 'notarized' })).toBe([
      '速くしました', '', '### 新しくできること', '- 話せるようになりました。', '', '### 直したこと', '- 止まるのを直しました。',
      '', '---', '', 'Faster', '', '### New', '- You can talk.', '', '### Fixed', '- Fixed a hang.',
      '', '---', '', '署名：Windows は署名なし · macOS は署名あり・公証あり', '',
    ].join('\n'));
    const hidden = releaseBody({ version: '0.1.3', date: '2026-12-17', visible: false }, { mac: 'none' });
    expect(hidden).toContain('内部の改善だけで、使い方は変わりません。');
    expect(hidden).toContain('Internal improvements only.');
    expect(hidden).toContain('macOS 版はありません');
    expect(() => releaseBody(visible, { mac: 'maybe' })).toThrow('Mac の状態');
  });
  it('signing-mac.txt から Mac の状態を読む', () => {
    expect(macState(null)).toBe('building');
    expect(macState('mac_signed=false\nmac_notarized=false\n')).toBe('unsigned');
    expect(macState('mac_signed=true\nmac_notarized=false\n')).toBe('signed');
    expect(macState('mac_signed=true\nmac_notarized=true\n')).toBe('notarized');
  });
  it('body と bundle を出す。原稿が崩れていれば出さない', () => {
    put('releases/0.1.5.json', frag(visible));
    put('releases/0.1.6.json', frag({ version: '0.1.6', date: '2026-12-17', visible: false }));
    let out = '';
    cli(['body', 'v0.1.5', '--mac', 'unsigned'], { root, out: (s: string) => { out = s; } });
    expect(out).toMatch(/^速くしました\n/);
    expect(out).toContain('macOS は署名なし');
    const signing = path.join(root, 'signing-mac.txt');
    fs.writeFileSync(signing, 'mac_signed=true\nmac_notarized=true\n');
    cli(['body', '0.1.5', '--signing', signing], { root, out: (s: string) => { out = s; } });
    expect(out).toContain('公証あり');
    expect(() => cli(['body', '0.1.7'], { root })).toThrow('releases/0.1.7.json がありません');
    cli(['bundle'], { root, out: (s: string) => { out = s; } });
    expect(JSON.parse(out).map((r: { version: string }) => r.version)).toEqual(['0.1.6', '0.1.5']);
    expect(bundleJson([visible])).toMatch(/\n$/);
    put('releases/0.1.7.json', '{');
    expect(() => cli(['bundle'], { root })).toThrow('直す所があります');
  });
});

describe('書き忘れの検査', () => {
  const ch = (status: string, file: string) => ({ status, file });
  it('製品に入るパスか', () => {
    for (const f of ['src/main/index.ts', 'desktop/x', 'build/icon.png', 'resources/a', 'package.json', 'electron-builder.yml', 'scripts/after-pack.cjs']) expect(isShippingPath(f)).toBe(true);
    for (const f of ['docs/releases.md', 'tests/unit/a.test.ts', 'tools/lint-ui.py', '.github/workflows/ci.yml', 'releases/0.1.1.json', 'scripts/release.mjs']) expect(isShippingPath(f)).toBe(false);
  });
  it('製品の変更に断片か版の原稿が無ければ止める', () => {
    const none = () => null;
    expect(rangeErrors([ch('M', 'docs/a.md')], none).errors).toEqual([]);
    expect(rangeErrors([ch('M', 'src/a.ts'), ch('A', 'releases/unreleased/a.json')], none).errors).toEqual([]);
    expect(rangeErrors([ch('M', 'src/a.ts'), ch('A', 'releases/0.1.20.json')], none).errors).toEqual([]);
    const miss = rangeErrors([ch('M', 'src/a.ts'), ch('M', 'releases/unreleased/old.json')], none).errors;
    expect(miss.join()).toContain('リリースノートの断片がありません');
    expect(miss.join()).toContain('src/a.ts');
    expect(rangeErrors([ch('M', 'src/a.ts'), ch('D', 'releases/unreleased/a.json')], none).errors.length).toBe(1);
  });
  it('依存の欄だけの変更は免除する', () => {
    const pkg = (deps: Record<string, string>, version = '0.1.0') => JSON.stringify({ name: 'albireo', version, dependencies: deps });
    const read = (before: string, after: string) => (_f: string, side: string) => (side === 'base' ? before : after);
    expect(isDependencyOnlyChange(['package.json', 'package-lock.json'], read(pkg({ a: '1' }), pkg({ a: '2' })))).toBe(true);
    expect(isDependencyOnlyChange(['package.json'], read(pkg({ a: '1' }), pkg({ a: '1' }, '0.1.1')))).toBe(false);
    expect(rangeErrors([ch('M', 'package.json'), ch('M', 'package-lock.json')], read(pkg({ a: '1' }), pkg({ a: '2' }))).errors).toEqual([]);
  });
  it('引数（タグの . を含む範囲・release の枝・版）', () => {
    expect(parseArgs(['--range', 'v0.1.19..abc'])).toMatchObject({ base: 'v0.1.19', head: 'abc' });
    expect(() => parseArgs(['--range', 'a...b'])).toThrow('<base>..<head>');
    expect(() => parseArgs(['--range', 'ab'])).toThrow('<base>..<head>');
    expect(() => parseArgs(['--version', 'x'])).toThrow('X.Y.Z');
    expect(() => parseArgs(['--what'])).toThrow('使い方');
  });
  it('git の差分から検査する（範囲・release の枝・版）', () => {
    put('releases/0.1.5.json', frag(visible));
    const rows = (...r: [string, string][]) => r.flatMap(([s, f]) => [s, f]).join('\0') + '\0';
    let diff = rows(['M', 'src/a.ts']);
    const git = (...args: string[]) => {
      if (args[0] === 'diff') return diff;
      throw new Error('no');
    };
    expect(lint(['--range', 'a..b'], { root, git }).errors.join()).toContain('断片がありません');
    diff = rows(['M', 'src/a.ts'], ['A', 'releases/unreleased/a.json']);
    put('releases/unreleased/a.json', frag({ kind: 'better', items: [item()] }));
    expect(lint(['--range', 'a..b'], { root, git }).errors).toEqual([]);
    // release/<版> の枝では断片の代わりに版の原稿を見る（断片が残っていれば止める）
    expect(lint(['--range', 'a..b', '--branch', 'release/0.1.5'], { root, git }).errors.join()).toContain('断片が残っています');
    fs.rmSync(path.join(root, 'releases', 'unreleased'), { recursive: true });
    expect(lint(['--range', 'a..b', '--branch', 'release/0.1.5'], { root, git }).errors).toEqual([]);
    expect(lint(['--version', '0.1.6'], { root, git }).errors.join()).toContain('releases/0.1.6.json がありません');
    expect(lint(['--range', 'a..b', '--branch', 'release/0.1.6-beta.1'], { root, git }).errors.join()).toContain('releases/0.1.6-beta.1.json がありません');
    put('releases/unreleased/bad.json', frag({ kind: 'better', items: [item('句点なし', 'x')] }));
    expect(lint([], { root, git }).errors.join()).toContain('「。」で終える');
  });
});
