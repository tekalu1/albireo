import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { download, locate } from '../../../src/main/voice/model-download';

let dir: string;
const file = { file: 'voice.bin', url: 'https://example.invalid/voice', bytes: 6,
  sha256: createHash('sha256').update('abcdef').digest('hex') };
const spec = { dirName: '.', files: [file] };
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'albireo-voice-')); });
afterEach(async () => { await rm(dir, { recursive: true }); });

it('同じサイズで中身が違う参照元を使わず、消しもしない', async () => {
  await writeFile(join(dir, file.file), 'broken');
  expect(await locate([dir], spec)).toBeUndefined();
  expect(await readFile(join(dir, file.file), 'utf8')).toBe('broken');
});

it('切断後は残りだけ取り、照合済みなら通信しない', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('abc'))
    .mockResolvedValueOnce(new Response('def', { status: 206, headers: { 'content-range': 'bytes 3-5/6' } }));
  const progress = vi.fn();
  await expect(download(dir, file, progress, request)).rejects.toThrow('network');
  expect(await locate([dir], spec)).toBeUndefined();
  await download(dir, file, progress, request);
  expect(request.mock.calls[1][1]?.headers).toEqual({ Range: 'bytes=3-' });
  expect(await locate([dir], spec)).toBe(dir);
  await download(dir, file, progress, request);
  expect(request).toHaveBeenCalledTimes(2);
  expect(progress).toHaveBeenLastCalledWith(6);
});

it('破損時は次回取り直す。範囲指定が効かない配布元にも対応する', async () => {
  await writeFile(join(dir, file.file + '.part'), 'abc');
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('broken'))
    .mockResolvedValueOnce(new Response('abcdef'));
  await expect(download(dir, file, vi.fn(), request)).rejects.toThrow('checksum');
  expect(await locate([dir], spec)).toBeUndefined();
  await download(dir, file, vi.fn(), request);
  expect(request.mock.calls[1][1]?.headers).toEqual({});
  expect(await locate([dir], spec)).toBe(dir);
});
