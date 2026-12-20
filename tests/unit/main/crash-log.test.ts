// 本体で起きた例外の控え（src/main/crash-log.ts）：<userData>/logs/main.log に足し、大きくなったら 1 つ前に退避する
import { afterEach, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = vi.hoisted(() => ({ path: '' }));
vi.mock('electron', () => ({ app: { getPath: () => dir.path } }));
const { crashLogPath, logCrash } = await import('../../../src/main/crash-log');

afterEach(() => { if (dir.path) rmSync(dir.path, { recursive: true, force: true }); });

it('本体で起きた例外を <userData>/logs/main.log に足す', () => {
  dir.path = mkdtempSync(join(tmpdir(), 'albireo-crash-'));
  logCrash('startup', new Error('boom'));
  logCrash('unhandledRejection', 'plain');
  const text = readFileSync(crashLogPath(), 'utf8');
  expect(text).toContain('startup: Error: boom');
  expect(text).toContain('unhandledRejection: plain');
});

it('控えが大きくなったら 1 つ前に退避して書き直す', () => {
  dir.path = mkdtempSync(join(tmpdir(), 'albireo-crash-'));
  mkdirSync(join(dir.path, 'logs'), { recursive: true });
  writeFileSync(crashLogPath(), 'x'.repeat(600 * 1024));
  logCrash('startup', new Error('new'));
  expect(readFileSync(crashLogPath(), 'utf8')).toContain('startup: Error: new');
  expect(existsSync(crashLogPath() + '.old')).toBe(true);
});
