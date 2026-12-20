import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { cliPath, findClaude, findExecutable, searchDirs } from '../../../src/main/agents/claude-path';

const root = mkdtempSync(join(tmpdir(), 'albireo-claude-'));
afterAll(() => rmSync(root, { recursive: true }));

function executable(file: string) {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '', { mode: 0o755 });
  return path;
}

it('絶対パスだけで探し、PATH、個人のインストール先、npm の順で見つける', () => {
  const bin = join(root, 'with space');
  const env = { PATH: ['.', '', '"' + bin + '"'].join(delimiter), USERPROFILE: root, APPDATA: root };
  executable('with space/claude.cmd');
  expect(findClaude(env, 'win32')).toBeUndefined();
  const npm = executable('npm/node_modules/@anthropic-ai/claude-code/cli.js');
  expect(findClaude(env, 'win32')).toBe(npm);
  const local = executable('.local/bin/claude.exe');
  expect(findClaude(env, 'win32')).toBe(local);
  const path = executable('with space/claude.exe');
  expect(findClaude(env, 'win32')).toBe(path);
});

it('Windows の OpenCode は npm の包み（opencode-ai）の中の exe も見つける（.cmd は使わない）', () => {
  const bin = join(root, 'node-dir');
  const env = { PATH: bin, USERPROFILE: join(root, 'oc-home') };
  executable('node-dir/opencode.cmd');
  expect(findExecutable('opencode', env, 'win32')).toBeUndefined();
  const exe = executable('node-dir/node_modules/opencode-ai/bin/opencode.exe');
  expect(findExecutable('opencode', env, 'win32')).toBe(exe);
});

it('Windows の Copilot は npm の包み（@github/copilot）の中のネイティブの exe も見つける（.cmd は使わない）', () => {
  const bin = join(root, 'cp-dir');
  const env = { PATH: bin, USERPROFILE: join(root, 'cp-home') };
  executable('cp-dir/copilot.cmd');
  expect(findExecutable('copilot', env, 'win32')).toBeUndefined();
  const exe = executable('cp-dir/node_modules/@github/copilot-win32-x64/copilot.exe');
  expect(findExecutable('copilot', env, 'win32')).toBe(exe);
});

it('Mac では PATH に加えて /opt/homebrew/bin・/usr/local/bin・個人のインストール先も探す', () => {
  const home = join(root, 'mac-home');
  // ログインシェルは試験では呼ばない（存在しないパスを SHELL にして、呼ばれたら空で返るようにする）
  const env = { PATH: ['/usr/bin', '.', 'rel/bin'].join(delimiter), HOME: home, SHELL: join(root, 'shell-a') };
  const dirs = searchDirs(env, 'darwin');
  expect(dirs).toContain('/usr/bin');
  expect(dirs).toContain('/opt/homebrew/bin');
  expect(dirs).toContain('/usr/local/bin');
  expect(dirs).toContain(join(home, '.local', 'bin'));
  expect(dirs).toContain(join(home, '.npm-global', 'bin'));
  expect(dirs).toContain(join(home, '.volta', 'bin'));
  expect(dirs).not.toContain('.');
  expect(dirs).not.toContain('rel/bin');

  const brew = executable('brew/bin/claude');
  const env2 = { PATH: '/opt/homebrew/bin', HOME: home, SHELL: join(root, 'shell-b') };
  // Windows の試験でも同じ join になるよう、ディレクトリは実際の join で作る
  expect(findExecutable('claude', { ...env2, PATH: join(root, 'brew', 'bin') }, 'darwin')).toBe(brew);
  const npm = executable('mac-home/.npm-global/bin/codex');
  expect(findExecutable('codex', { PATH: '', HOME: home, SHELL: join(root, 'shell-c') }, 'darwin')).toBe(npm);
  expect(findExecutable('opencode', { PATH: '', HOME: home, SHELL: join(root, 'shell-d') }, 'darwin')).toBeUndefined();
  const open = executable('mac-home/.local/bin/opencode');
  expect(findExecutable('opencode', { PATH: '', HOME: home, SHELL: join(root, 'shell-e') }, 'darwin')).toBe(open);
  // Mac では .exe や .cmd は見ない
  executable('mac-home/.local/bin/claude.exe');
  expect(findExecutable('claude', { PATH: '', HOME: join(root, 'empty-home'), SHELL: join(root, 'shell-f') }, 'darwin')).toBeUndefined();
});

it('CLI の子に渡す PATH は、Mac では探した場所（ログインシェルの PATH など）を足し、Windows ではそのまま', () => {
  const home = join(root, 'path-home');
  const env = { PATH: '/usr/bin', HOME: home, SHELL: join(root, 'shell-path') };
  const mac = cliPath('/usr/bin', env, 'darwin')!.split(delimiter);
  expect(mac[0]).toBe('/usr/bin');
  expect(mac).toContain('/opt/homebrew/bin');
  expect(mac).toContain(join(home, '.local', 'bin'));
  expect(cliPath('C:\\Windows;C:\\Tools', env, 'win32')).toBe('C:\\Windows;C:\\Tools');
});
