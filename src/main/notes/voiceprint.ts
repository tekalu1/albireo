/// <reference types="electron-vite/node" />
// 声の特徴（話者の埋め込み）を、この PC の中で取る。議事録の「話者を分ける」（src/main/notes/diarize.ts がまとめる）。
// Pleiad（OzEngineJP/pleiad）の core/voice/voiceprint.mjs（Apache-2.0、commit fa5c77882）から移植。子プロセスは Albireo の声と同じ utilityProcess にした。
// 中身は sherpa-onnx-node（Apache-2.0）と 3D-Speaker の CAM++（192 個の数）。音は外へ出さない。
// モデル（約 28 MB）はリポジトリに入れず、初めて使うときに決まった出どころから取り、sha256 を確かめてからデータの場所に置く。
// 使えないとき（取れない・確かめが合わない・部品を読めない・遅い）は unavailable（分けずに、行は 自分・相手 A のまま）。
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { app, utilityProcess } from 'electron';
import { STALL_LIMIT_MS, VOICEPRINT_EMBED_MS, VOICEPRINT_LOAD_MS } from '@shared/execution-limits';
import { childOptions } from '../voice/stt-speech.mjs';
import { unit } from './diarize';
import workerPath from './voiceprint-worker.mjs?modulePath';

export const VOICE_MODEL = Object.freeze({
  id: 'campplus-zh-en-16k-advanced',
  file: '3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx',
  // k2-fsa/sherpa-onnx のリリースの添付（タグ名の綴りは出どころのまま）
  url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx',
  sha256: '53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b',
  maxBytes: 64 * 1024 * 1024,
  dim: 192,
});
/** 使えなかったら、しばらくは試し直さない（Pleiad の RETRY_AFTER_MS） */
const RETRY_AFTER_MS = 10 * 60_000;
/** 使わない間は子を止める（モデルを読んだままメモリーを持たない。Pleiad の IDLE_MS） */
const IDLE_MS = 5 * 60_000;

const fail = (code: string, message: string) => Object.assign(new Error(message), { code });

async function fileDigest(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** モデルを取り込む（もう置いてあり、確かめが合えば取らない）。データが STALL_LIMIT_MS 届かなければ止める。置いた場所を返す */
export async function ensureModel(dir: string, model = VOICE_MODEL, request: typeof fetch = fetch): Promise<string> {
  const destination = join(dir, model.file);
  if (existsSync(destination)) {
    if (await fileDigest(destination) === model.sha256) return destination;
    rmSync(destination, { force: true });
  }
  mkdirSync(dir, { recursive: true });
  const pending = join(dir, `.${randomUUID()}.part`);
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const reset = () => { clearTimeout(timer); timer = setTimeout(() => controller.abort(), STALL_LIMIT_MS); };
  try {
    reset();
    const response = await request(model.url, { redirect: 'follow', signal: controller.signal });
    if (!response.ok || !response.body) throw fail('download', `model download failed: ${response.status}`);
    const hash = createHash('sha256');
    const out = createWriteStream(pending, { flags: 'wx' });
    let size = 0;
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        reset();
        size += chunk.length;
        if (size > model.maxBytes) throw fail('download', 'model too large');
        hash.update(chunk);
        if (!out.write(chunk)) await new Promise<void>(resolve => out.once('drain', () => resolve()));
      }
    } finally { await new Promise<void>(resolve => out.end(() => resolve())); }
    if (hash.digest('hex') !== model.sha256) throw fail('checksum', 'model checksum mismatch');
    renameSync(pending, destination);
    return destination;
  } finally {
    clearTimeout(timer);
    rmSync(pending, { force: true });
  }
}

type Reply = { id: number; error?: boolean; dim?: number; e?: number[] | null };

function startRunner(onExit: () => void) {
  const proc = utilityProcess.fork(workerPath, [], { serviceName: 'Albireo Voiceprint', env: childOptions().env, stdio: 'ignore' });
  const jobs = new Map<number, { resolve(r: Reply): void; reject(e: Error): void; timer: NodeJS.Timeout }>();
  let seq = 0, alive = true;
  const died = () => {
    if (!alive) return;
    alive = false;
    for (const job of jobs.values()) { clearTimeout(job.timer); job.reject(fail('crash', 'voiceprint runner exited')); }
    jobs.clear();
    onExit();
  };
  proc.on('message', (msg: Reply) => {
    const job = jobs.get(msg?.id);
    if (!job) return;
    jobs.delete(msg.id);
    clearTimeout(job.timer);
    if (msg.error) job.reject(fail('failed', 'voiceprint failed'));
    else job.resolve(msg);
  });
  proc.once('exit', died);
  return {
    get alive() { return alive; },
    get busy() { return jobs.size > 0; },
    call(body: Record<string, unknown>, limitMs: number, code: string): Promise<Reply> {
      if (!alive) return Promise.reject(fail('crash', 'voiceprint runner is not running'));
      const id = ++seq;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { jobs.delete(id); reject(fail(code, 'voiceprint timed out')); proc.kill(); }, limitMs);
        jobs.set(id, { resolve, reject, timer });
        proc.postMessage({ id, ...body });
      });
    },
    stop() { if (alive) proc.kill(); },
  };
}

/** 声の特徴を取る部品（PC に 1 つ）。ready() で用意し（初回はモデルを取る）、embed() で 1 行の特徴を取る */
export function createVoiceprint(dir: string) {
  let child: ReturnType<typeof startRunner> | null = null;
  let preparing: Promise<boolean> | null = null;
  let failedAt = 0, failed = false, idleTimer: NodeJS.Timeout | undefined;
  const idle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (child && !child.busy) { child.stop(); child = null; } }, IDLE_MS);
    idleTimer.unref?.();
  };
  async function prepare() {
    const made = startRunner(() => { if (child === made) { child = null; failed = true; failedAt = Date.now(); } });
    try {
      await made.call({ t: 'probe' }, VOICEPRINT_LOAD_MS, 'slow');
      const file = await ensureModel(dir);
      const { dim } = await made.call({ t: 'open', file }, VOICEPRINT_LOAD_MS, 'slow');
      if (dim !== VOICE_MODEL.dim) throw fail('load', 'unexpected model shape');
      return made;
    } catch (error) { made.stop(); throw error; }
  }
  const voiceprint = {
    async ready(): Promise<boolean> {
      if (child?.alive) return true;
      if (failed && Date.now() - failedAt < RETRY_AFTER_MS) return false;
      preparing ??= prepare().then(
        made => { child = made; failed = false; idle(); return true; },
        () => { failed = true; failedAt = Date.now(); return false; },
      ).finally(() => { preparing = null; });
      return preparing;
    },
    /** 1 行の特徴（長さ 1）。短すぎて取れなければ null。子が落ちた・固まったときは投げる */
    async embed(pcm: Uint8Array): Promise<Float32Array | null> {
      if (!child?.alive && !(await voiceprint.ready())) return null;
      if (!child) throw fail('crash', 'voiceprint runner is not running');
      const { e } = await child.call({ t: 'embed', pcm: new Uint8Array(pcm) }, VOICEPRINT_EMBED_MS, 'slow');
      idle();
      return e ? unit(e) : null;
    },
    close() { clearTimeout(idleTimer); child?.stop(); child = null; },
  };
  return voiceprint;
}

export type Voiceprint = ReturnType<typeof createVoiceprint>;

let shared: Voiceprint | undefined;
/**
 * PC に 1 つの声の特徴の部品。議事録の話者分けと、声の会話の「自分の声だけに反応する」が同じモデル・同じ子を使う
 * （CAM++ を 2 つ読まない。議事録の録音中は声の会話が止まるので、同時には使わない）
 */
export function sharedVoiceprint(): Voiceprint {
  return shared ??= createVoiceprint(join(app.getPath('userData'), 'models'));
}
