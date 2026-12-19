import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { extractRuntime } from '../voice/downloads';
import { valid } from '../voice/model-download';
import { runtime, runtimeHash } from './model';

const bin = (dir: string) => join(dir, 'bin-' + runtime.sha256);

// 名前順に「ファイル名・NUL・SHA-256 の生バイト」を連結する。自動選択される DLL も対象。
async function runtimeDigest(dir: string) {
  const hash = createHash('sha256');
  const entries = await readdir(dir, { withFileTypes: true });
  if (entries.some(entry => !entry.isFile())) throw new Error('voice.download.checksum');
  for (const name of entries.map(entry => entry.name).sort()) {
    hash.update(name).update('\0').update(createHash('sha256').update(await readFile(join(dir, name))).digest());
  }
  return hash.digest('hex');
}

export async function executable(dir: string) {
  if (!runtimeHash || await runtimeDigest(bin(dir)).catch(() => '') !== runtimeHash) return;
  return join(bin(dir), process.platform === 'win32' ? 'llama-server.exe' : 'llama-server');
}

const installs = new Map<string, Promise<void>>();
export function installRuntime(dir: string) {
  const pending = installs.get(dir);
  if (pending) return pending;
  const task = install(dir).finally(() => installs.delete(dir));
  installs.set(dir, task);
  return task;
}

async function install(dir: string) {
  if (await executable(dir)) return;
  const zip = join(dir, runtime.file);
  if (!runtimeHash || !await valid(zip, runtime)) throw new Error('voice.download.checksum');
  const staging = await mkdtemp(join(dir, 'extract-'));
  try {
    await extractRuntime(zip, staging);
    if (await runtimeDigest(staging) !== runtimeHash) throw new Error('voice.download.checksum');
    await rm(bin(dir), { recursive: true, force: true });
    await rename(staging, bin(dir));
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
