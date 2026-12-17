import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// 公開前の検査（tools/lint-publish.py）の試験。語の一覧はリポジトリの外から渡す。見本の語はここで作る（本物の語は書かない）。
const SCRIPT = resolve('tools/lint-publish.py');

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'albireo-lint-publish-'));
  dirs.push(root);
  for (const [rel, body] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, body);
  }
  return root;
}

function cleanEnv(extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, PYTHONUTF8: '1' };
  for (const k of ['ALBIREO_PUBLISH_TERMS_FILE', 'ALBIREO_PUBLISH_TERMS', 'CI', 'GITHUB_ACTIONS']) delete env[k];
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return env;
}

function run(root: string, opts: { args?: string[]; env?: Record<string, string | undefined> } = {}): { ok: boolean; out: string } {
  try {
    const out = execFileSync('python', ['-X', 'utf8', SCRIPT, '--root', root, ...(opts.args ?? [])], {
      encoding: 'utf8',
      env: cleanEnv(opts.env),
    });
    return { ok: true, out };
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string };
    return { ok: false, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
}

function termsFile(text: string): string {
  const dir = tree({});
  const p = join(dir, 'terms.txt');
  writeFileSync(p, text, 'utf8');
  return p;
}

describe('lint-publish', () => {
  it('普通のファイルだけなら通る（手元では語の一覧が無くても通る）', () => {
    const root = tree({ 'src/a.ts': 'export const x = 1;\n', 'docs/images/ok.png': 'binary\0data' });
    const r = run(root);
    expect(r.ok).toBe(true);
    expect(r.out).toContain('名前の検査（term）は飛ばした');
  });

  it('画面写しの置き場と、docs/images 以外の docs の画像で落ちる', () => {
    const shots = tree({ 'docs/shots/a.png': 'x' });
    expect(run(shots).out).toContain('path_shots_dir');
    const verify = tree({ 'docs/verify/report.md': 'x' });
    expect(run(verify).out).toContain('path_shots_dir');
    const img = tree({ 'docs/other/pic.png': 'x' });
    expect(run(img).out).toContain('path_image_outside_docs_images');
  });

  it('鍵の形で落ちる', () => {
    const fake = ['fw', '_', 'a'.repeat(24)].join('');
    const root = tree({ 'src/key.ts': `export const k = '${fake}';\n` });
    const r = run(root);
    expect(r.ok).toBe(false);
    expect(r.out).toContain('secret_fw');
  });

  it('個人のホームのパスで落ちる（見本の名前は通る）', () => {
    const bad = tree({ 'src/a.ts': ['C:', '\\', 'Users', '\\', 'someone', '\\', 'x'].join('') });
    expect(run(bad).out).toContain('path_win_user');
    const good = tree({ 'src/a.ts': ['C:', '\\', 'Users', '\\', 'user', '\\', 'x'].join('') });
    expect(run(good).ok).toBe(true);
  });

  it('語の一覧は --terms・環境変数のファイル・環境変数の値から読める。当たったらファイルと行だけを出し、語は出さない', () => {
    const sample = 'ExampleName';
    const root = tree({ 'src/a.ts': `// ok\n// ${sample} のメモ\n` });
    const file = termsFile(`# 見本\n${sample.toLowerCase()}\n`);

    const byArg = run(root, { args: ['--terms', file] });
    expect(byArg.ok).toBe(false);
    expect(byArg.out).toContain('src/a.ts:2: term');
    expect(byArg.out).not.toContain(sample);

    const byFileEnv = run(root, { env: { ALBIREO_PUBLISH_TERMS_FILE: file } });
    expect(byFileEnv.ok).toBe(false);
    expect(byFileEnv.out).toContain('src/a.ts:2: term');

    const byEnv = run(root, { env: { ALBIREO_PUBLISH_TERMS: `foo\n${sample}\n` } });
    expect(byEnv.ok).toBe(false);
    expect(byEnv.out).toContain('src/a.ts:2: term');
    expect(byEnv.out).not.toContain(sample);
  });

  it('CJK の語も当たる（ファイルと行だけを出す）', () => {
    const sample = '見本名';
    const root = tree({ 'src/a.ts': `// ${sample} のメモ\n` });
    const file = termsFile(`${sample}\n`);
    const r = run(root, { args: ['--terms', file] });
    expect(r.ok).toBe(false);
    expect(r.out).toContain('src/a.ts:1: term');
    expect(r.out).not.toContain(sample);
  });

  it('--commits はコミットの作者・メール・本文を見る（語は出さない）', () => {
    const sample = 'ExampleName';
    const root = tree({ 'a.txt': 'x\n' });
    const git = (args: string[], env: Record<string, string> = {}) =>
      execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
    const who = (name: string) => ({
      GIT_AUTHOR_NAME: name,
      GIT_AUTHOR_EMAIL: 'someone@example.com',
      GIT_COMMITTER_NAME: name,
      GIT_COMMITTER_EMAIL: 'someone@example.com',
    });
    git(['init', '-q']);
    git(['add', '-A']);
    git(['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'first'], who('ok'));
    const base = git(['rev-parse', 'HEAD']).trim();
    git(['-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'second'], who(`h-${sample}`));
    const file = termsFile(`${sample.toLowerCase()}\n`);

    const r = run(root, { args: ['--terms', file, '--commits', `${base}..HEAD`] });
    expect(r.ok).toBe(false);
    expect(r.out).toMatch(/commit [0-9a-f]{7}: author: term/);
    expect(r.out).toMatch(/commit [0-9a-f]{7}: committer: term/);
    expect(r.out).not.toContain(sample);

    const clean = run(root, { args: ['--terms', file, '--commits', `${base}~0..${base}`] });
    expect(clean.ok).toBe(true);
    expect(clean.out).toContain('0 コミット');
  });

  it('CI では語の一覧が無ければ落ちる', () => {
    const root = tree({ 'src/a.ts': 'export const x = 1;\n' });
    const r = run(root, { env: { GITHUB_ACTIONS: 'true' } });
    expect(r.ok).toBe(false);
    expect(r.out).toContain('PUBLISH_DENY_TERMS');
    const ok = run(root, { env: { GITHUB_ACTIONS: 'true', ALBIREO_PUBLISH_TERMS: 'foo\n' } });
    expect(ok.ok).toBe(true);
  });
});
