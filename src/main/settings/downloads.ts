// ダウンロードの束ね（オンボーディングの「はじめる」の後に裏で落とす。O-18・O-19）。持ち主：単位 F。
// 中身は C（src/main/computer/downloads.ts）と D（src/main/voice/downloads.ts）が持つ。
// まだ無い単位があっても動くよう、import.meta.glob で「あれば読む」にする（無ければ空）。
/// <reference types="vite/client" />
import type { DownloadItem, DownloadProgress } from '@shared/onboarding';

import { fastDownloads, memoryEnough, startFastDownload } from '../fast/downloads';
import { localSupported } from '../fast/local';
import { loadSettings } from '../store/settings';

type Source = {
  list: () => DownloadItem[] | Promise<DownloadItem[]>;
  start: (id: string, onProgress: (p: DownloadProgress) => void) => Promise<void> | void;
};

const mods = import.meta.glob(['../computer/downloads.ts', '../voice/downloads.ts']);

async function sources(): Promise<Source[]> {
  const out: Source[] = [];
  for (const [path, load] of Object.entries(mods)) {
    try {
      const m = (await load()) as Record<string, unknown>;
      const isVoice = path.includes('/voice/');
      const list = m[isVoice ? 'voiceDownloads' : 'computerDownloads'];
      const start = m[isVoice ? 'startVoiceDownload' : 'startComputerDownload'];
      if (typeof list === 'function' && typeof start === 'function') out.push({ list: list as Source['list'], start: start as Source['start'] });
    } catch {
      // その単位の作りかけは飛ばす
    }
  }
  return out;
}

const owners = new Map<string, Source>();
const progress = new Map<string, DownloadProgress>();

export async function listDownloads(): Promise<DownloadItem[]> {
  const all: DownloadItem[] = [];
  for (const s of await sources()) {
    for (const item of await s.list()) { owners.set(item.id, s); all.push(item); }
  }
  return all.concat(fastDownloads());
}

/** 同じ id を 2 度押しても 1 本だけ。終わった・落ちたものは今の状態をすぐ返す */
export async function startDownload(id: string, emit: (p: DownloadProgress) => void): Promise<void> {
  if (id === 'fast') {
    const fast = loadSettings().fast;
    if (!fast?.enabled || fast.way !== 'local') return;
    const total = fastDownloads()[0].bytes;
    if (!memoryEnough()) {
      emit({ id, received: 0, total, done: false, error: 'fast.download.memory' });
      return;
    }
    // 音声の実行ファイルがまだ無いだけのときは止めない（装置の確認は取得の後に回せる）
    if (!localSupported()) {
      emit({ id, received: 0, total, done: false, error: 'fast.download.stop' });
      return;
    }
    await startFastDownload(id, emit);
    return;
  }
  const had = progress.get(id);
  if (had && !had.error) { emit(had); return; }
  if (!owners.size) await listDownloads();
  const s = owners.get(id);
  if (!s) { emit({ id, received: 0, total: 0, done: false, error: 'unknown' }); return; }
  const first = { id, received: 0, total: 0, done: false };
  progress.set(id, first);
  emit(first);
  try {
    await s.start(id, (p) => { progress.set(id, p); emit(p); });
  } catch (e) {
    const p = { ...(progress.get(id) ?? first), done: false, error: (e as Error).message || 'failed' };
    progress.set(id, p);
    emit(p);
  }
}
