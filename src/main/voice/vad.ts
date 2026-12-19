/// <reference types="electron-vite/node" />
// 人の声かどうか（Silero VAD v5）を、通話の音の流れに沿って見る。中身は vad-worker.mjs（utilityProcess）。
// 咳・物音で読み上げを止めたり、話しかけられたと受け取ったりしないために使う（Issue #32）。
// モデル（約 2.3 MB）はほかの声のモデルと同じ置き場に取り、sha256 を確かめてから使う。
// 取れない・読めない・子が落ちたときは使わない（これまでどおり音の大きさだけで判定する）。
import { join } from 'node:path';
import { app, utilityProcess } from 'electron';
import { download } from './model-download';
import { VAD_MODEL } from './vad-model';
import { childOptions } from './stt-speech.mjs';
import { createSpeechTimeline } from './self-voice';
import workerPath from './vad-worker.mjs?modulePath';

/** 使えなかったら、しばらくは試し直さない */
const RETRY_AFTER_MS = 10 * 60_000;
/** 部品とモデルの読み込みを待つ間（超えたら音の大きさだけの判定のまま続ける） */
const LOAD_WAIT_MS = 10_000;

type Reply = { id: number; error?: boolean; d?: boolean };

/** モデルを置き場に取る（もう正しく置いてあれば取らない。初回設定のダウンロードでも取る）。置いた場所を返す */
export async function vadModelFile(): Promise<string> {
  return download(join(app.getPath('userData'), 'models', VAD_MODEL.dirName), VAD_MODEL.files[0], () => {});
}

let runner: ReturnType<typeof startRunner> | null = null;
let preparing: Promise<ReturnType<typeof startRunner> | null> | null = null;
let failedAt = 0;

function startRunner() {
  const proc = utilityProcess.fork(workerPath, [], { serviceName: 'Albireo Voice Activity', env: childOptions().env, stdio: 'ignore' });
  const jobs = new Map<number, (r: Reply | null) => void>();
  let seq = 0, alive = true;
  proc.on('message', (msg: Reply) => {
    const done = jobs.get(msg?.id);
    if (!done) return;
    jobs.delete(msg.id);
    done(msg.error ? null : msg);
  });
  proc.once('exit', () => {
    alive = false;
    for (const done of jobs.values()) done(null);
    jobs.clear();
    if (runner === made) { runner = null; failedAt = Date.now(); }
  });
  const made = {
    get alive() { return alive; },
    call(body: Record<string, unknown>): Promise<Reply | null> {
      if (!alive) return Promise.resolve(null);
      const id = ++seq;
      return new Promise(resolve => { jobs.set(id, resolve); proc.postMessage({ id, ...body }); });
    },
    stop() { if (alive) proc.kill(); },
  };
  return made;
}

async function prepare() {
  const made = startRunner();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), LOAD_WAIT_MS); timer.unref?.(); });
  try {
    const ok = await Promise.race([(async () => {
      if (!await made.call({ t: 'probe' })) return false;
      const file = await vadModelFile();
      return !!await made.call({ t: 'open', file });
    })(), timeout]);
    if (!ok) throw new Error('vad.unavailable');
    return made;
  } catch {
    made.stop();
    failedAt = Date.now();
    return null;
  } finally { clearTimeout(timer); }
}

/** 部品を用意する（裏で。待たない）。使えるようになるまでは available が false */
function ensure() {
  if (runner?.alive || preparing) return;
  if (failedAt && Date.now() - failedAt < RETRY_AFTER_MS) return;
  preparing = prepare().then(made => { runner = made; return made; }).finally(() => { preparing = null; });
}

export interface SpeechDetector {
  /** VAD が使える（使えなければ音の大きさだけで判定する） */
  readonly available: boolean;
  /** 音を 1 つ入れる。start・end は音の流れの中の位置（ms） */
  push(frame: Uint8Array, start: number, end: number): void;
  /** [start, end] に人の声があったか。分からなければ null */
  speechIn(start: number, end: number): boolean | null;
  close(): void;
}

/**
 * 通話 1 本ぶんの見張り。onDetect(end, on) は VAD が 1 つの音を見終えるたびに呼ぶ。
 * 子の答えは届いた順に表へ書く（子は 1 本なので、入れた順に返る）
 */
export function createSpeechDetector(onDetect: (end: number, on: boolean) => void = () => {}): SpeechDetector {
  ensure();
  const timeline = createSpeechTimeline();
  let closed = false, started = false;
  return {
    get available() { return !closed && !!runner?.alive; },
    push(frame, start, end) {
      if (closed) return;
      const made = runner;
      if (!made?.alive) { ensure(); return; }
      if (!started) { started = true; void made.call({ t: 'reset' }); }
      void made.call({ t: 'frame', pcm: new Uint8Array(frame) }).then(reply => {
        if (closed || !reply) return;
        timeline.record(start, end, !!reply.d);
        onDetect(end, !!reply.d);
      });
    },
    speechIn(start, end) { return runner?.alive ? timeline.speechIn(start, end) : null; },
    close() { closed = true; timeline.reset(); },
  };
}

export function closeVad() {
  runner?.stop();
  runner = null;
}
