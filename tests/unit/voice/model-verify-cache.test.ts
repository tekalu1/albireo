// 数 GB のモデルの照合：起動し直しても、ファイルが変わっていなければ SHA-256 で読み直さない
import { createHash } from 'node:crypto';
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const read = vi.hoisted(() => ({ streams: 0 }));
vi.mock('node:fs', async importOriginal => {
  const real = await importOriginal<typeof import('node:fs')>();
  return {
    ...real,
    createReadStream: (...args: Parameters<typeof real.createReadStream>) => {
      read.streams++;
      return real.createReadStream(...args);
    },
  };
});
const electron = vi.hoisted(() => ({ userData: '' }));
vi.mock('electron', () => ({ app: { getPath: () => electron.userData } }));

const asset = {
  file: 'voice.bin', bytes: 6, url: 'https://example.invalid/voice',
  sha256: createHash('sha256').update('abcdef').digest('hex'),
};
let dir = '';
const load = async () => {
  vi.resetModules();
  return import('../../../src/main/voice/model-download');
};
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'albireo-verify-'));
  electron.userData = dir;
  await writeFile(join(dir, asset.file), 'abcdef');
  read.streams = 0;
});
afterEach(async () => {
  vi.resetModules();
  await rm(dir, { recursive: true, force: true });
});

it('照合済みの印を残し、次の起動では読み直さない。ファイルが変われば読み直す', async () => {
  const path = join(dir, asset.file);
  let m = await load();
  expect(await m.valid(path, asset)).toBe(true);
  expect(read.streams).toBe(1);

  read.streams = 0;
  m = await load();   // 起動し直し（メモリの控えは消える）
  expect(await m.valid(path, asset)).toBe(true);
  expect(read.streams).toBe(0);

  // 同じ大きさでも中身が変わったら照合し直し、合わなければ false
  await writeFile(path, 'xxxxxx');
  await utimes(path, new Date(1_000_000), new Date(2_000_000));
  read.streams = 0;
  m = await load();
  expect(await m.valid(path, asset)).toBe(false);
  expect(read.streams).toBe(1);
});
