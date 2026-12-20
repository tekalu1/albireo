// scripts/release.mjs（版を出す 2 段: prepare と publish）。一時のリポジトリと裸の origin で、本物の git を通して確かめる。
// gh（PR を作る・CI の結果を読む）だけ偽物にする。
//
// 本物の git を何十回も起こすので、Windows の runner では遅い（0.1.4 の Release の check で、prepare から publish までの 1 本が
// 7054ms・6963ms かかり、既定の 5000ms で時間切れになった。PR の CI でも 4623ms）。速くするために:
//   - 土台のリポジトリ（裸の origin と、版に入れる変更を載せた work）は beforeAll で 1 回だけ作り、試験ごとにフォルダーを写す
//   - git の設定は環境変数で渡し（git config を起こさない）、commit・fetch・push の後に git が裏で起こす自動の片付け
//     （maintenance・gc）を止める
//   - prepare から publish までの 1 本を、prepare と CI の待ち・publish の 2 本に分ける
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bumpPatch, ciState, main, parseArgs } from '../../../scripts/release.mjs';

// 本物の git を通す試験の上限。速くした後も、Windows の runner では 1 本が数秒かかり、同じ試験でも回によって
// 1.5 倍ほど揺れる（4623ms〜7054ms）。既定の 5000ms では揺れの分の余裕が無いので、git を通す試験だけ広げる。
const REAL_GIT_TEST_TIMEOUT_MS = 20_000;

let template = '';
let dir = '';
let work = '';
let gh: string[][] = [];
let checks: unknown[] = [];

// 作者・コミッター・署名・自動の片付けの設定。リポジトリの .git/config に書かず、git を起こすたびに環境変数で渡す
const GIT_CONFIG: [string, string][] = [
  ['user.name', 'tester'],
  ['user.email', 'tester@example.com'],
  ['commit.gpgsign', 'false'],
  ['tag.gpgsign', 'false'],
  ['maintenance.auto', 'false'],
  ['gc.auto', '0'],
  ['receive.autogc', 'false'],
];
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_COUNT: String(GIT_CONFIG.length),
  ...Object.fromEntries(GIT_CONFIG.flatMap(([key, value], i) => [[`GIT_CONFIG_KEY_${i}`, key], [`GIT_CONFIG_VALUE_${i}`, value]])),
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const run = (cmd: string, args: string[], cwd: string) => {
  if (cmd !== 'gh') return git(cwd, ...args);
  gh.push(args);
  if (args[0] === 'pr') return 'https://example.invalid/pull/1';
  return JSON.stringify({ check_runs: checks });
};
const release = (...argv: string[]) => main(argv, { root: work, run, log: () => {} });
const version = () => JSON.parse(fs.readFileSync(path.join(work, 'package.json'), 'utf8')).version;

beforeAll(() => {
  template = fs.mkdtempSync(path.join(os.tmpdir(), 'albireo-release-template-'));
  const origin = path.join(template, 'origin.git');
  const base = path.join(template, 'work');
  fs.mkdirSync(base);
  git(template, 'init', '-q', '--bare', '-b', 'main', origin);
  git(base, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(base, 'package.json'), '{\n  "name": "albireo",\n  "version": "0.1.0"\n}\n');
  fs.writeFileSync(path.join(base, 'package-lock.json'),
    '{\n  "name": "albireo",\n  "version": "0.1.0",\n  "packages": {\n    "": {\n      "name": "albireo",\n      "version": "0.1.0"\n    }\n  }\n}\n');
  git(base, 'add', '.');
  git(base, 'commit', '-q', '-m', 'first');
  // 写した先でも同じ origin.git を指すように、work からの相対で置く（git は work で起こす）
  git(base, 'remote', 'add', 'origin', '../origin.git');
  git(base, 'push', '-q', '-u', 'origin', 'main');
  // 版に入れる変更（0.1.2 のときと同じく、枝の上の変更ごと release に載せる）
  git(base, 'switch', '-q', '-c', 'feat/x');
  fs.writeFileSync(path.join(base, 'x.txt'), 'x\n');
  git(base, 'add', 'x.txt');
  git(base, 'commit', '-q', '-m', 'x を足す');
});

afterAll(() => {
  fs.rmSync(template, { recursive: true, force: true });
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'albireo-release-'));
  fs.cpSync(template, dir, { recursive: true });
  work = path.join(dir, 'work');
  gh = [];
  checks = [];
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('scripts/release.mjs', () => {
  it('引数と版の上げ方', () => {
    expect(parseArgs(['prepare', '--dry-run'])).toMatchObject({ step: 'prepare', dryRun: true });
    expect(parseArgs(['publish', 'v0.1.3'])).toMatchObject({ step: 'publish', version: '0.1.3' });
    expect(() => parseArgs([])).toThrow('使い方');
    expect(() => parseArgs(['--push'])).toThrow('知らない引数');
    expect(() => parseArgs(['prepare', '0.1.3'])).toThrow('知らない引数');
    expect(bumpPatch('0.1.9')).toBe('0.1.10');
  });

  it('次のパッチの先行版を重ねて同じ版で正式に出す', () => {
    const { beta } = parseArgs(['prepare', '--beta']);
    expect(bumpPatch('0.1.27', beta)).toBe('0.1.28-beta.1');
    expect(bumpPatch('0.1.28-beta.1', beta)).toBe('0.1.28-beta.2');
    expect(bumpPatch('0.1.28-beta.2')).toBe('0.1.28');
    expect(parseArgs(['publish', 'v0.1.28-beta.2']).version).toBe('0.1.28-beta.2');
    expect(() => parseArgs(['publish', '--beta'])).toThrow();
    expect(() => parseArgs(['publish', '0.1.28-beta.0'])).toThrow();
  });

  it('CI の結果は最後に走った check を見る', () => {
    const run = (status: string, conclusion: string | null, started_at: string, name = 'check') => ({ name, status, conclusion, started_at });
    expect(ciState([])).toBe('missing');
    expect(ciState([run('completed', 'success', '1', 'other')])).toBe('missing');
    expect(ciState([run('in_progress', null, '1')])).toBe('pending');
    expect(ciState([run('completed', 'failure', '1'), run('completed', 'success', '2')])).toBe('success');
    expect(ciState([run('completed', 'success', '2'), run('completed', 'failure', '1')])).toBe('success');
    expect(ciState([run('completed', 'success', '1'), run('completed', 'failure', '2')])).toBe('failure');
  });

  it('prepare --dry-run は何も変えない', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
    expect(release('prepare', '--dry-run')).toMatchObject({ newVersion: '0.1.1', branch: 'release/0.1.1', dryRun: true });
    expect(git(work, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('feat/x');
    expect(version()).toBe('0.1.0');
    expect(gh).toEqual([]);
  });

  it('prepare で版のコミットと PR。CI が通るまで publish は止まり、main もタグも変えない', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
    expect(release('prepare')).toMatchObject({ newVersion: '0.1.1', branch: 'release/0.1.1', pr: 'https://example.invalid/pull/1' });
    expect(git(work, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('release/0.1.1');
    expect(version()).toBe('0.1.1');
    expect(git(work, 'log', '--format=%s', '-2')).toBe('R: 版を 0.1.1 にする\nx を足す');
    const head = git(work, 'rev-parse', 'HEAD');
    expect(git(work, 'ls-remote', 'origin', 'refs/heads/release/0.1.1')).toContain(head);
    expect(gh[0].slice(0, 6)).toEqual(['pr', 'create', '--base', 'main', '--head', 'release/0.1.1']);

    // CI が終わっていなければ止まる（待ち続けない）。main もタグも変えない
    expect(() => release('publish')).toThrow('まだ終わっていません');
    checks = [{ name: 'check', status: 'in_progress', conclusion: null, started_at: '1' }];
    expect(() => release('publish', '0.1.1')).toThrow('まだ終わっていません');
    checks = [{ name: 'check', status: 'completed', conclusion: 'failure', started_at: '1' }];
    expect(() => release('publish', '0.1.1')).toThrow('通っていません（failure）');
    expect(git(work, 'ls-remote', 'origin', 'refs/tags/v0.1.1')).toBe('');
    expect(git(work, 'ls-remote', 'origin', 'refs/heads/main')).not.toContain(head);
    expect(gh.at(-1)?.[1]).toBe(`repos/{owner}/{repo}/commits/${head}/check-runs?per_page=100`);
  });

  it('CI が通ってから publish で main へ fast-forward とタグ', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
    release('prepare');
    const head = git(work, 'rev-parse', 'HEAD');
    checks = [{ name: 'check', status: 'completed', conclusion: 'success', started_at: '2' }];
    expect(release('publish', '--dry-run')).toMatchObject({ version: '0.1.1', head, dryRun: true });
    expect(git(work, 'ls-remote', 'origin', 'refs/heads/main')).not.toContain(head);
    expect(release('publish')).toMatchObject({ version: '0.1.1', head, tag: 'v0.1.1', dryRun: false });
    expect(git(work, 'ls-remote', 'origin', 'refs/heads/main')).toContain(head);
    // 注釈付きのタグが head を指す
    expect(git(work, 'cat-file', '-t', 'v0.1.1')).toBe('tag');
    expect(git(work, 'ls-remote', 'origin', 'refs/tags/v0.1.1^{}')).toContain(head);
    expect(() => release('publish', '0.1.1')).toThrow('タグ v0.1.1 は手元に既にあります');
  });

  it('main が先に進んでいたら publish は止まり、何も送らない', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
    release('prepare');
    const head = git(work, 'rev-parse', 'HEAD');
    const other = path.join(dir, 'other');
    git(dir, 'clone', '-q', path.join(dir, 'origin.git'), other);
    fs.writeFileSync(path.join(other, 'y.txt'), 'y\n');
    git(other, 'add', 'y.txt');
    git(other, 'commit', '-q', '-m', 'y');
    git(other, 'push', '-q', 'origin', 'main');
    checks = [{ name: 'check', status: 'completed', conclusion: 'success', started_at: '1' }];
    expect(() => release('publish', '0.1.1')).toThrow('main が release/0.1.1 の外へ進んでいます');
    expect(git(work, 'ls-remote', 'origin', 'refs/heads/main')).not.toContain(head);
    expect(git(work, 'tag', '-l')).toBe('');
  });

  it('prepare は断片を releases/<版>.json に集めて消し、見える項目があれば題を求める', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
    const frag = path.join(work, 'releases', 'unreleased');
    fs.mkdirSync(frag, { recursive: true });
    fs.writeFileSync(path.join(frag, 'faster.json'), JSON.stringify({ kind: 'better', items: [{ ja: '速くなりました。', en: 'Faster.' }] }));
    fs.writeFileSync(path.join(frag, 'tests.json'), JSON.stringify({ visible: false }));
    git(work, 'add', 'releases');
    git(work, 'commit', '-q', '-m', '断片');
    const now = () => new Date(2026, 11, 20, 1, 0);
    const prep = (...argv: string[]) => main(argv, { root: work, run, log: () => {}, now });

    expect(prep('prepare', '--dry-run')).toMatchObject({ notes: { version: '0.1.1', date: '2026-12-20', sections: [{ kind: 'better' }] } });
    expect(() => prep('prepare')).toThrow('題が要ります');
    expect(version()).toBe('0.1.0');

    prep('prepare', '--title-ja', '速くしました', '--title-en', 'Faster');
    const notes = JSON.parse(fs.readFileSync(path.join(work, 'releases', '0.1.1.json'), 'utf8'));
    expect(notes).toEqual({
      version: '0.1.1', date: '2026-12-20', title: { ja: '速くしました', en: 'Faster' },
      sections: [{ kind: 'better', items: [{ ja: '速くなりました。', en: 'Faster.' }] }],
    });
    expect(fs.existsSync(frag) ? fs.readdirSync(frag) : []).toEqual([]);
    expect(git(work, 'show', '--name-status', '--format=', 'HEAD').split('\n').sort()).toEqual([
      'A\treleases/0.1.1.json', 'D\treleases/unreleased/faster.json', 'D\treleases/unreleased/tests.json', 'M\tpackage-lock.json', 'M\tpackage.json',
    ]);
    expect(gh[0].at(-1)).toContain('リリースノート: releases/0.1.1.json（速くしました）');
  });

  it('断片が無ければ見えない版の原稿を作る（題は要らない）', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
    release('prepare');
    const notes = JSON.parse(fs.readFileSync(path.join(work, 'releases', '0.1.1.json'), 'utf8'));
    expect(notes).toMatchObject({ version: '0.1.1', visible: false });
    expect(Object.keys(notes)).toEqual(['version', 'date', 'visible']);
  });

  it('prepare は origin/main を含まない HEAD・上がった版・残った変更では止まる', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
    fs.writeFileSync(path.join(work, 'x.txt'), 'changed\n');
    expect(() => release('prepare')).toThrow('変更が残っています');
    git(work, 'checkout', '-q', '--', 'x.txt');
    release('prepare');
    expect(() => release('prepare')).toThrow('版がもう上がっています');
    git(work, 'switch', '-q', '--orphan', 'lonely');
    git(work, 'commit', '-q', '--allow-empty', '-m', 'lonely');
    expect(() => release('prepare')).toThrow('origin/main を含んでいません');
  });
});
