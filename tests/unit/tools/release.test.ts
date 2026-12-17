// scripts/release.mjs（版を出す 2 段: prepare と publish）。一時のリポジトリと裸の origin で、本物の git を通して確かめる。
// gh（PR を作る・CI の結果を読む）だけ偽物にする。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bumpPatch, ciState, main, parseArgs } from '../../../scripts/release.mjs';

let dir = '';
let work = '';
let gh: string[][] = [];
let checks: unknown[] = [];

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const identity = (cwd: string) => {
  git(cwd, 'config', 'user.name', 'tester');
  git(cwd, 'config', 'user.email', 'tester@example.com');
  git(cwd, 'config', 'commit.gpgsign', 'false');
  git(cwd, 'config', 'tag.gpgsign', 'false');
};
const run = (cmd: string, args: string[], cwd: string) => {
  if (cmd !== 'gh') return git(cwd, ...args);
  gh.push(args);
  if (args[0] === 'pr') return 'https://example.invalid/pull/1';
  return JSON.stringify({ check_runs: checks });
};
const release = (...argv: string[]) => main(argv, { root: work, run, log: () => {} });
const version = () => JSON.parse(fs.readFileSync(path.join(work, 'package.json'), 'utf8')).version;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'albireo-release-'));
  const origin = path.join(dir, 'origin.git');
  work = path.join(dir, 'work');
  fs.mkdirSync(work);
  git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
  git(work, 'init', '-q', '-b', 'main');
  identity(work);
  fs.writeFileSync(path.join(work, 'package.json'), '{\n  "name": "albireo",\n  "version": "0.1.0"\n}\n');
  fs.writeFileSync(path.join(work, 'package-lock.json'),
    '{\n  "name": "albireo",\n  "version": "0.1.0",\n  "packages": {\n    "": {\n      "name": "albireo",\n      "version": "0.1.0"\n    }\n  }\n}\n');
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'first');
  git(work, 'remote', 'add', 'origin', origin);
  git(work, 'push', '-q', '-u', 'origin', 'main');
  // 版に入れる変更（0.1.2 のときと同じく、枝の上の変更ごと release に載せる）
  git(work, 'switch', '-q', '-c', 'feat/x');
  fs.writeFileSync(path.join(work, 'x.txt'), 'x\n');
  git(work, 'add', 'x.txt');
  git(work, 'commit', '-q', '-m', 'x を足す');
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

  it('CI の結果は最後に走った check を見る', () => {
    const run = (status: string, conclusion: string | null, started_at: string, name = 'check') => ({ name, status, conclusion, started_at });
    expect(ciState([])).toBe('missing');
    expect(ciState([run('completed', 'success', '1', 'other')])).toBe('missing');
    expect(ciState([run('in_progress', null, '1')])).toBe('pending');
    expect(ciState([run('completed', 'failure', '1'), run('completed', 'success', '2')])).toBe('success');
    expect(ciState([run('completed', 'success', '2'), run('completed', 'failure', '1')])).toBe('success');
    expect(ciState([run('completed', 'success', '1'), run('completed', 'failure', '2')])).toBe('failure');
  });

  it('prepare --dry-run は何も変えない', () => {
    expect(release('prepare', '--dry-run')).toMatchObject({ newVersion: '0.1.1', branch: 'release/0.1.1', dryRun: true });
    expect(git(work, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('feat/x');
    expect(version()).toBe('0.1.0');
    expect(gh).toEqual([]);
  });

  it('prepare で版のコミットと PR、CI が通ってから publish で main へ fast-forward とタグ', () => {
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
    expect(gh.at(-1)?.[1]).toBe(`repos/{owner}/{repo}/commits/${head}/check-runs?per_page=100`);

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

  it('main が先に進んでいたら publish は止まり、何も送らない', () => {
    release('prepare');
    const head = git(work, 'rev-parse', 'HEAD');
    const other = path.join(dir, 'other');
    git(dir, 'clone', '-q', path.join(dir, 'origin.git'), other);
    identity(other);
    fs.writeFileSync(path.join(other, 'y.txt'), 'y\n');
    git(other, 'add', 'y.txt');
    git(other, 'commit', '-q', '-m', 'y');
    git(other, 'push', '-q', 'origin', 'main');
    checks = [{ name: 'check', status: 'completed', conclusion: 'success', started_at: '1' }];
    expect(() => release('publish', '0.1.1')).toThrow('main が release/0.1.1 の外へ進んでいます');
    expect(git(work, 'ls-remote', 'origin', 'refs/heads/main')).not.toContain(head);
    expect(git(work, 'tag', '-l')).toBe('');
  });

  it('prepare は origin/main を含まない HEAD・上がった版・残った変更では止まる', () => {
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
