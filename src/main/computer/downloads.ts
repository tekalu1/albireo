import { existsSync, statSync } from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { DownloadItem, DownloadProgress } from '@shared/onboarding';
import { browserExecutable, localPath, supported, total, url, verified } from './helper';

const id = 'agent-browser';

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
