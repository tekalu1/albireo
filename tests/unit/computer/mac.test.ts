import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test, vi } from 'vitest';

const paths = vi.hoisted(() => ({ root: '', app: '' }));
vi.mock('electron', () => ({ app: { getPath: () => paths.root, getAppPath: () => paths.app } }));

import { browserExecutable, localPath, supported, total, url, verified } from '../../../src/main/computer/helper';
import { helperEnvironment, sessionEnvironment } from '../../../src/main/computer/env';

const root = mkdtempSync(join(tmpdir(), 'albireo-mac-'));
paths.root = join(root, 'user');
paths.app = join(root, 'app');
afterAll(() => rmSync(root, { recursive: true, force: true }));

test('agent-browser は Windows x64 と Mac の arm64・x64 を扱い、ほかは扱わない', () => {
  expect(supported('win32', 'x64')).toBe(true);
  expect(supported('darwin', 'arm64')).toBe(true);
  expect(supported('darwin', 'x64')).toBe(true);
  expect(supported('linux', 'x64')).toBe(false);
  expect(supported('win32', 'arm64')).toBe(false);
  expect(total('darwin', 'arm64')).toBe(15803440);
  expect(total('darwin', 'x64')).toBe(17441576);
  expect(total('linux', 'x64')).toBe(0);
  expect(url('darwin', 'arm64')).toBe('https://github.com/vercel-labs/agent-browser/releases/download/v0.39.1/agent-browser-darwin-arm64');
  expect(url('darwin', 'x64')).toMatch(/agent-browser-darwin-x64$/);
  expect(url('linux', 'x64')).toBeFalsy();
  expect(localPath('darwin', 'x64')).toBe(join(paths.root, 'computer', '0.39.1', 'agent-browser-darwin-x64'));
});

test('Mac の同梱版・取得済み版は中身を照合してから使う', () => {
  const arm = localPath('darwin', 'arm64')!;
  mkdirSync(join(arm, '..'), { recursive: true });
  copyFileSync('node_modules/agent-browser/bin/agent-browser-darwin-arm64', arm);
  expect(verified(arm, 'darwin', 'arm64')).toBe(true);
  expect(verified(arm, 'darwin', 'x64')).toBe(false);
  expect(browserExecutable('darwin', 'arm64')).toBe(arm);

  const bundled = join(paths.app, 'node_modules/agent-browser/bin/agent-browser-darwin-x64');
  mkdirSync(join(bundled, '..'), { recursive: true });
  copyFileSync('node_modules/agent-browser/bin/agent-browser-darwin-x64', bundled);
  expect(browserExecutable('darwin', 'x64')).toBe(bundled);

  // 1 バイトでも違えば使わない
  writeFileSync(arm, Buffer.concat([Buffer.from([0]), Buffer.alloc(15803439)]));
  expect(verified(arm, 'darwin', 'arm64')).toBe(false);
  expect(browserExecutable('darwin', 'arm64')).toBeUndefined();
  expect(browserExecutable('linux', 'x64')).toBeUndefined();
});

test('補助プロセスへ Mac の変数を通し、鍵などは通さない', () => {
  const saved = { ...process.env };
  try {
    Object.assign(process.env, {
      HOME: '/Users/tester', TMPDIR: '/var/folders/x', USER: 'tester', LANG: 'ja_JP.UTF-8', TZ: 'Asia/Tokyo',
      OPENAI_API_KEY: 'secret', ANTHROPIC_API_KEY: 'secret',
    });
    const env = helperEnvironment();
    expect(env.HOME).toBe('/Users/tester');
    expect(env.TMPDIR).toBe('/var/folders/x');
    expect(env.USER).toBe('tester');
    expect(env.LANG).toBe('ja_JP.UTF-8');
    expect(env.TZ).toBe('Asia/Tokyo');
    expect(env.PATH).toBe(process.env.PATH);
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
  const dir = join(root, 'session');
  const session = sessionEnvironment(dir);
  expect(session.AGENT_BROWSER_SESSION).toMatch(/^albireo-[0-9a-f]{12}$/);
  expect(session.AGENT_BROWSER_SOCKET_DIR).toBe(join(dir, 'socket'));
  expect(session.AGENT_BROWSER_PROFILE).toBe(join(dir, 'chrome'));
  expect(session.HOME).toBe(helperEnvironment().HOME);
});
