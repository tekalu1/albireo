import { app } from 'electron';
import { join } from 'node:path';
import { loadSettings } from '../store/settings';
import { devices, pickDevice } from '../voice/stt-speech.mjs';
import { hasNvidia, speechPath } from '../voice/downloads';
import { FAST_MIN_VRAM } from '@shared/execution-limits';
import { installedModel, memoryEnough } from './downloads';
import { projector, runtime, runtimeHash, weights } from './model';
import { LocalServer } from './server';
import { plugLocalDecisionRuntime } from './decision';
import { installQuitWait } from '../quit';

// CPU では判定に 0.5〜1.2 秒。無音 0.5 秒と合わせて 1.0〜1.7 秒になり、
// 従来の 1.2 秒を超え得る。文字起こしとも CPU を取り合うため、今は GPU のみ。
// CPU を許す場合はここで文字専用の装置を選び、画像の問いは送らない。
/** 手元で動かす土台（対応する OS・実行系・メモリ）があるか。装置の名前は音声の実行ファイルから調べる */
export function localSupported(): boolean {
  const supported = process.platform === 'win32' && process.arch === 'x64'
    || process.platform === 'darwin' && process.arch === 'arm64';
  return supported && !!runtimeHash && !!runtime.bytes && !!runtime.sha256 && memoryEnough();
}

export async function localDevice(): Promise<string | undefined> {
  if (!localSupported()) return;
  try {
    const executable = await speechPath();
    const device = executable && pickDevice(await devices(executable));
    if (device && (process.platform === 'darwin' || device.memory_total >= FAST_MIN_VRAM)) return device.name;
  } catch { /* 音声の実行系が未準備、または GPU を検出できない */ }
}

/** 画面に出す手元の動く場所。音声の実行ファイルがまだ無く装置を調べられないだけのときは、対応する GPU を前提にする */
export async function localAccelerator(): Promise<'nvidia' | 'metal' | 'cpu'> {
  if (!localSupported()) return 'cpu';
  if (await localDevice()) return process.platform === 'darwin' ? 'metal' : 'nvidia';
  const executable = await speechPath().catch(() => undefined);
  if (executable) return 'cpu';   // 装置を調べられて見つからなかった
  return process.platform === 'darwin' ? 'metal' : hasNvidia() ? 'nvidia' : 'cpu';
}

let server: LocalServer | undefined;
let generation = 0;
let quitting = false;
/** 終了で決定モデルの子を止め終えるのを待つ上限。computer の QUIT_STOP_WAIT_MS と同じ 2500ms */
const LOCAL_QUIT_WAIT_MS = 2500;

export function registerLocal() {
  installQuitWait(app, 'will-quit', () => {
    quitting = true;
    return stopLocal();
  }, LOCAL_QUIT_WAIT_MS);
  refreshLocal();
}

export function stopLocal() {
  generation++;
  plugLocalDecisionRuntime(undefined);
  const previous = server;
  server = undefined;
  return previous?.stop();
}

export function refreshLocal() {
  if (quitting) return;
  const fast = loadSettings().fast;
  if (!fast?.enabled || fast.way !== 'local') { void stopLocal(); return; }
  if (server) return;
  const id = ++generation;
  void Promise.all([installedModel(), localDevice()]).then(([dir, device]) => {
    if (generation !== id || !dir || !device) return;
    server = new LocalServer({
      dir, device, model: join(dir, weights[0].file), projector: join(dir, projector.file),
    });
    plugLocalDecisionRuntime(server);
    void server.start();
  }).catch(() => { /* 未準備なら従来の待ちに戻す */ });
}
