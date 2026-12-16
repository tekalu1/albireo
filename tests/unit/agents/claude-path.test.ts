import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { findClaude } from '../../../src/main/agents/claude-path';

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
