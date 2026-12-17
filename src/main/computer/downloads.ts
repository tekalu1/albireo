import { existsSync, statSync } from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { DownloadItem, DownloadProgress } from '@shared/onboarding';
import { browserExecutable, localPath, supported, total, url, verified } from './helper';

const id = 'agent-browser';

export function computerDownloads(): DownloadItem[] {
  return supported() ? [{ id, bytes: total(), label: 'agent-browser', owner: 'computer' }] : [];
}

export async function startComputerDownload(item: string, emit: (p: DownloadProgress) => void) {
  if (item !== id || !supported()) throw new Error('computer.platform');
  const size = total();
  const source = url()!;
  let received = 0;
  const report = (done = false, error?: string) => emit({ id, total: size, received, done, error });
  try {
    if (browserExecutable()) { received = size; report(true); return; }
    const path = localPath()!;
    const part = path + '.part';
    await mkdir(dirname(path), { recursive: true });
    received = existsSync(part) ? statSync(part).size : 0;
    if (received >= size) received = 0;
    report();
    const res = await fetch(source, { headers: received ? { Range: 'bytes=' + received + '-' } : {}, signal: AbortSignal.timeout(180000) });
    if (res.status === 200) received = 0;
    else if (res.status !== 206 || res.headers.get('content-range') !== 'bytes ' + received + '-' + (size - 1) + '/' + size) {
      throw new Error();
    }
    if (!res.body) throw new Error();
    const file = await open(part, received ? 'a' : 'w');
    try {
      for await (const data of res.body) {
        if (received + data.length > size) throw new Error();
        await file.writeFile(data);
        received += data.length;
        report();
      }
    } finally { await file.close(); }
    if (received < size) throw new Error();
    if (!verified(part)) { await rm(part); received = 0; report(false, 'computer.integrity'); return; }
    await rename(part, path);
    report(true);
  } catch { report(false, 'computer.download'); }
}
