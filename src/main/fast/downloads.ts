// 手元で動かす決定モデルのダウンロード。声のモデルと同じく .part と Range で続きから取る。
import { app } from 'electron';
import { statfs } from 'node:fs/promises';
import { totalmem } from 'node:os';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import type { DownloadItem, DownloadProgress } from '@shared/onboarding';
import type { FastDownloadState, FastDownloadStatus } from '@shared/fast';
import { download, locate, valid } from '../voice/model-download';
import { DOWNLOAD_PROGRESS_MS, FAST_MIN_RAM } from '@shared/execution-limits';
import { installRuntime } from './runtime';
import { FAST_BYTES, FAST_MODEL } from './model';

export const FAST_DOWNLOAD_ID = 'fast';
const modelRoot = () => join(app.getPath('userData'), 'models');
const modelDir = () => join(modelRoot(), FAST_MODEL.dirName);
export async function installedModel() {
  const dir = await locate([modelRoot()], FAST_MODEL);
  // 初回のみ、旧版で取得済みの ZIP も展開する。
  if (dir) await installRuntime(dir);
  return dir;
}
async function partSize() {
  let received = 0;
  for (const file of FAST_MODEL.files) {
    const path = join(modelDir(), file.file);
    received += await valid(path, file) ? file.bytes : statSync(path + '.part', { throwIfNoEntry: false })?.size ?? 0;
  }
  return received;
}

let current: FastDownloadStatus = { state: 'none', received: 0, total: FAST_BYTES };
export const memoryEnough = () => totalmem() >= FAST_MIN_RAM;
let cancellations = 0;
let running: { controller: AbortController; promise: Promise<void> } | undefined;

function status(state: FastDownloadState, received = current.received, missing?: number): FastDownloadStatus {
  return { state, received, total: FAST_BYTES, ...(missing ? { missing } : {}) };
}

export async function fastDownloadStatus(): Promise<FastDownloadStatus> {
  if (running || current.state !== 'none') return current;
  const dir = await installedModel().catch(() => undefined);
  if (running) return current;
  if (dir) return current = status('ok', FAST_BYTES);
  const part = await partSize();
  if (running) return current;
  if (part) return current = status('stop', part);
  return current = status('none', 0);
}

export function fastDownloads(): DownloadItem[] {
  return [{ id: FAST_DOWNLOAD_ID, label: 'レスポンスを速くする', bytes: FAST_BYTES, owner: 'agent' }];
}

function emitProgress(emit: (p: DownloadProgress) => void, done = false, error?: string) {
  emit({ id: FAST_DOWNLOAD_ID, received: current.received, total: current.total, done, ...(error && { error }), ...(current.missing && { missing: current.missing }) });
}

/** 空き容量を始める前に見る。足りなければ不足量を missing に入れて fast.download.space で終える */
async function missingSpace(): Promise<number> {
  const root = app.getPath('userData');
  const free = await statfs(root).then((s) => Number(s.bavail) * Number(s.bsize)).catch(() => Infinity);
  const need = FAST_BYTES - await partSize();
  return Number.isFinite(free) && free < need ? need - free : 0;
}

export async function startFastDownload(id: string, emit: (p: DownloadProgress) => void): Promise<void> {
  if (id !== FAST_DOWNLOAD_ID) return;
  if (running) {
    const active = running, before = cancellations;
    await active.promise;
    if (!active.controller.signal.aborted || running || before !== cancellations) return;
  }
  const controller = new AbortController();
  const promise = transfer(controller.signal, emit).finally(() => { running = undefined; });
  running = { controller, promise };
  await promise;
}

async function transfer(signal: AbortSignal, emit: (p: DownloadProgress) => void) {
  try {
    current = status('run', await partSize());
    emitProgress(emit);
    if (!memoryEnough()) throw new Error('memory');
    if (!await installedModel()) {
      const missing = await missingSpace();
      signal.throwIfAborted();
      if (missing) {
        current = status('space', await partSize(), missing);
        return emitProgress(emit, false, 'fast.download.space');
      }
      let completed = 0, updated = 0;
      for (const file of FAST_MODEL.files) {
        signal.throwIfAborted();
        if (!file.url || !file.sha256) throw new Error('unconfigured');
        await download(modelDir(), file, (bytes) => {
          current = status(bytes === file.bytes ? 'verify' : 'run', completed + bytes);
          if (!bytes || (bytes !== file.bytes && Date.now() - updated < DOWNLOAD_PROGRESS_MS)) return;
          updated = Date.now();
          emitProgress(emit);
        }, fetch, signal);
        completed += file.bytes;
      }
      await installRuntime(modelDir());
    }
    current = status('ok', FAST_BYTES);
    emitProgress(emit, true);
  } catch (error) {
    const e = error as NodeJS.ErrnoException;
    const kind = signal.aborted ? 'stop' : e.code === 'ENOSPC' ? 'space'
      : e.message === 'voice.download.checksum' ? 'checksum'
      : e.message === 'memory' ? 'memory' : 'network';
    current = status(kind, await partSize(), kind === 'space' ? await missingSpace() : undefined);
    emitProgress(emit, false, 'fast.download.' + kind);
  }
}

/** OFF・やり方を替えたときは止めて .part を残す（次は続きから） */
export function cancelFastDownload(): void {
  cancellations++;
  running?.controller.abort();
}
