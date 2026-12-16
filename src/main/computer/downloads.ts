import { app } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { DownloadItem, DownloadProgress } from '@shared/onboarding';

const filename = 'agent-browser-win32-x64.exe';
const id = 'agent-browser';
const total = 17922560;
const hash = 'af1ff5f2afd5c187fb50ac3bbc1e7114baadc180d67cef63f644af9031be5049';
const url = 'https://github.com/vercel-labs/agent-browser/releases/download/v0.39.1/' + filename;
const supported = () => process.platform === 'win32' && process.arch === 'x64';
const localPath = () => join(app.getPath('userData'), 'computer', '0.39.1', filename);

function verified(path: string) {
  return existsSync(path) && statSync(path).size === total &&
    createHash('sha256').update(readFileSync(path)).digest('hex') === hash;
}

/** 同梱済みならダウンロードしない。実行前に必ず固定版の中身を確認する。 */
export function browserExecutable() {
  if (!supported()) return;
  const bundled = join(app.getAppPath().replace(/\.asar$/, '.asar.unpacked'), 'node_modules/agent-browser/bin', filename);
  return [bundled, localPath()].find(verified);
}

export function computerDownloads(): DownloadItem[] {
  return supported() ? [{ id, bytes: total, label: 'agent-browser', owner: 'computer' }] : [];
}

export async function startComputerDownload(item: string, emit: (p: DownloadProgress) => void) {
  if (item !== id || !supported()) throw new Error('computer.platform');
  let received = 0;
  const report = (done = false, error?: string) => emit({ id, total, received, done, error });
  try {
    if (browserExecutable()) { received = total; report(true); return; }
    const path = localPath();
    const part = path + '.part';
    await mkdir(dirname(path), { recursive: true });
    received = existsSync(part) ? statSync(part).size : 0;
    if (received >= total) received = 0;
    report();
    const res = await fetch(url, { headers: received ? { Range: 'bytes=' + received + '-' } : {}, signal: AbortSignal.timeout(180000) });
    if (res.status === 200) received = 0;
    else if (res.status !== 206 || res.headers.get('content-range') !== 'bytes ' + received + '-' + (total - 1) + '/' + total) {
      throw new Error();
    }
    if (!res.body) throw new Error();
    const file = await open(part, received ? 'a' : 'w');
    try {
      for await (const data of res.body) {
        if (received + data.length > total) throw new Error();
        await file.writeFile(data);
        received += data.length;
        report();
      }
    } finally { await file.close(); }
    if (received < total) throw new Error();
    if (!verified(part)) { await rm(part); received = 0; report(false, 'computer.integrity'); return; }
    await rename(part, path);
    report(true);
  } catch { report(false, 'computer.download'); }
}
