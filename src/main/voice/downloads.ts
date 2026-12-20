import { app } from 'electron';
import { execFile, execFileSync } from 'node:child_process';
import { mkdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { DownloadItem, DownloadProgress } from '@shared/onboarding';
import { loadSettings } from '../store/settings';
import { DOWNLOAD_PROGRESS_MS } from '@shared/execution-limits';
import { STT_2B_MODEL, STT_MODEL, STT_NANO_MODEL } from './stt-model.mjs';
import { TTS_FILES } from './tts-model.mjs';
import { download, locate, valid, type Model } from './model-download';
import { VAD_MODEL } from './vad-model';
import { VOICE_MODEL } from '../notes/voiceprint-model';

const win = process.platform === 'win32' && process.arch === 'x64';
// Windows の CPU は Nano Q8 GGUF（speech.cpp の CPU）。Intel Mac は Metal 版が無いので ONNX の Nano int4 のまま。
export const nano = win
  ? { ...STT_NANO_MODEL, dirName: join(STT_NANO_MODEL.dirName, STT_NANO_MODEL.files[0].sha256) }
  : STT_MODEL;
export const gpu = { ...STT_2B_MODEL, dirName: join(STT_2B_MODEL.dirName, STT_2B_MODEL.files[0].sha256) };
export const tts = { dirName: 'supertonic-3-int8', files: TTS_FILES };
// 咳・物音を声と取り違えないための小さなモデル（約 2.3 MB）。読み上げの次に取る
export const vad = VAD_MODEL;

// speech.cpp 0.17.0 の配布物。Windows x64 は Vulkan（NVIDIA）版、Mac は Apple Silicon（arm64）の Metal 版。
// Pleiad scripts/pack-speech.cjs と同じ。実行前に展開後の値も確かめる。
const mac = process.platform === 'darwin';
const archive = mac
  ? {
      file: 'speech-0.17.0-macos-arm64-metal.zip', bytes: 6790212,
      url: 'https://github.com/nyosegawa/speech.cpp/releases/download/v0.17.0/speech-0.17.0-macos-arm64-metal.zip',
      sha256: '7e64b316f0ffbf4fe28b2f07a99fc429649df46031c0cfac9957b9f33faec4c1',
    }
  : {
      file: 'speech-0.17.0-windows-x64-vulkan.zip', bytes: 30189743,
      url: 'https://github.com/nyosegawa/speech.cpp/releases/download/v0.17.0/speech-0.17.0-windows-x64-vulkan.zip',
      sha256: 'eafa1bbf43f8d5476fc0c3c11a2d5d1eae0ffb845ca691fc76d449e6df050dda',
    };
const speech = mac
  ? { file: 'speech', bytes: 12478440, sha256: 'b7adbd6d4c6a8abce706464b5a6f9d974e5fdd030152465ca1ba505cb5d7157d' }
  : { file: 'speech.exe', bytes: 47804928, sha256: 'e10422efdad5817119dc0038415478c7be38072e60b0d812a939206582875ebb' };
const root = () => join(app.getPath('userData'), 'models');
// Cohere Transcribe 2.0（2B）を GPU で動かせる PC。Windows は Vulkan の NVIDIA、Mac は Apple Silicon の Metal。
const gpuSupported = win || (process.platform === 'darwin' && process.arch === 'arm64');
// speech.cpp の worker で動かすモデル（GPU の 2B、Windows の CPU の Nano Q8）は実行ファイルも要る。
const usesSpeech = (model: Model) => model === gpu || (win && model === nano);
const system = (exe: string) => {
  const dir = process.env.SystemRoot;
  if (process.platform !== 'win32' || !dir) throw new Error('voice.platform');
  return join(dir, 'System32', exe);
};
const bin = () => join(root(), 'speech-0.17.0');

// Pleiad のモデルは読むだけ。今の置き場（.pleiad）と、名前を替える前の置き場（.agent-host）の両方を見る。
export const modelPath = (spec: Model) => locate([
  root(),
  join(app.getPath('home'), '.pleiad', 'voice-models'),
  join(app.getPath('home'), '.agent-host', 'voice-models'),
], spec);

export async function speechPath(): Promise<string | undefined> {
  const local = process.env.LOCALAPPDATA;
  const candidates = [join(bin(), speech.file), join(app.getAppPath(), 'bin', speech.file)];
  if (process.platform === 'win32' && local) candidates.push(join(local, 'Programs', 'Pleiad', 'resources', 'app', 'bin', speech.file));
  for (const exe of candidates) if (await valid(exe, speech)) return exe;
}

// Pleiad core/voice/speech-gpu.mjs の PROBE_MS（5000）に合わせた、ドライバーの応答待ち
const PROBE_MS = 5000;

let nvidia: boolean | undefined;
export function hasNvidia(): boolean {
  if (process.platform !== 'win32' || process.arch !== 'x64') return false;
  if (nvidia === undefined) {
    try {
      const list = execFileSync(system('nvidia-smi.exe'), ['-L'], { windowsHide: true, timeout: PROBE_MS, stdio: ['ignore', 'pipe', 'ignore'] });
      nvidia = /NVIDIA/i.test(list.toString());
    } catch { nvidia = false; }
  }
  return nvidia;
}

export function recognitionModel() {
  if (!gpuSupported) return nano;
  const choice = loadSettings().call.stt;
  // Mac は Apple Silicon なら Metal で 2B を使う（自動）。Windows は NVIDIA があるときだけ。
  const auto = process.platform === 'darwin' || hasNvidia();
  return choice === 'cohere-gpu' || (choice === 'auto' && auto) ? gpu : nano;
}

function bytes(spec: Model) { return spec.files.reduce((n, f) => n + f.bytes, 0); }

// 初回設定の「文字起こし」1 行には、返事に必要な読み上げ、声かどうかを見るモデル、speech.cpp の実行ファイルも含める。
function item(model: Model): DownloadItem {
  return {
    id: 'stt', owner: 'voice', label: model === gpu ? 'Cohere Transcribe 2.0' : 'Cohere Transcribe 2.0 Nano',
    bytes: bytes(model) + bytes(tts) + bytes(vad) + VOICE_MODEL.bytes + (usesSpeech(model) ? archive.bytes : 0),
  };
}

export function voiceDownloads(): DownloadItem[] { return [item(recognitionModel())]; }

async function installModel(spec: Model, report: (n: number) => void) {
  if (await modelPath(spec)) { report(bytes(spec)); return; }
  const dir = join(root(), spec.dirName);
  let done = 0;
  for (const file of spec.files) {
    await download(dir, file, n => report(done + n));
    done += file.bytes;
  }
}

// 初回の声選びは文字起こしの取得完了より早い。小さい読み上げモデルから用意する。
let preparingVoice: Promise<void> | undefined;
export const waitForVoice = () => preparingVoice;

export async function extractRuntime(zip: string, staging: string, files: string[] = []) {
  await mkdir(staging, { recursive: true });
  if (mac) await promisify(execFile)('/usr/bin/ditto', ['-x', '-k', zip, staging]);
  else await promisify(execFile)(system('tar.exe'), ['-xf', zip, '-C', staging, ...files], { windowsHide: true });
}

async function install(model: Model, report: (n: number) => void) {
  preparingVoice = installModel(tts, report);
  try { await preparingVoice; } finally { preparingVoice = undefined; }
  await installModel(vad, n => report(bytes(tts) + n));
  const offset = bytes(tts) + bytes(vad);
  await installModel(model, n => report(offset + n));
  const modelDone = offset + bytes(model);
  if (usesSpeech(model) && !await speechPath()) {
    const dir = bin();
    const zip = await download(dir, archive, n => report(modelDone + n));
    const staging = join(dir, 'extract');
    await extractRuntime(zip, staging, [speech.file]);
    const exe = join(staging, speech.file);
    if (!await valid(exe, speech)) throw new Error('voice.download.checksum');
    await rename(exe, join(dir, speech.file));
  }
  const speechDone = modelDone + (usesSpeech(model) ? archive.bytes : 0);
  try {
    await download(root(), VOICE_MODEL, n => report(speechDone + n));
  } catch {
    // campplus は議事録の話者分けと、声の会話の自分の声の照合に使う。これが取れなくても文字起こしを止めず、初回録音時・声を覚えるときの取得に任せる
    report(speechDone + VOICE_MODEL.bytes);
  }
}

type Listener = (progress: DownloadProgress) => void;
const listeners = new Set<Listener>();
let running: Promise<void> | undefined;
const ready = new Set<() => void>();
export function onModelsReady(fn: () => void) { ready.add(fn); return () => ready.delete(fn); }

export function startVoiceDownload(id: string, onProgress: Listener): Promise<void> {
  if (id !== 'stt') return Promise.reject(new Error('voice.download.unknown'));
  listeners.add(onProgress);
  if (running) return running;
  const model = recognitionModel();
  const total = item(model).bytes;
  let received = 0, updated = 0;
  const emit = (done: boolean, error?: string) => {
    for (const notify of listeners) notify({ id, received, total, done, ...(error ? { error } : {}) });
  };
  running = install(model, n => {
    received = n;
    if (Date.now() - updated < DOWNLOAD_PROGRESS_MS) return;
    updated = Date.now();
    emit(false);
  }).then(() => {
    received = total;
    emit(true);
    for (const fn of ready) fn();
  }, (e: NodeJS.ErrnoException) => {
    emit(false, e.code === 'ENOSPC' ? 'voice.download.space' :
      e.message === 'voice.download.checksum' ? e.message : 'voice.download.network');
  }).finally(() => { running = undefined; listeners.clear(); });
  return running;
}
