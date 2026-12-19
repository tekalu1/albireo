/// <reference types="electron-vite/node" />
import { utilityProcess } from 'electron';
import { join } from 'node:path';
import type { Lang, Settings } from '@shared/settings';
import { SYNTHESIS_TIMEOUT_MS } from '@shared/execution-limits';
import { gpu, modelPath, nano, recognitionModel, speechPath, tts } from './downloads';
import { openGpu, openCpu, childOptions } from './stt-speech.mjs';
import { reading, speechParts } from './reading.mjs';
import { STT_THREADS } from './stt-model.mjs';
import { speechOptions } from './preferences';
import workerPath from './sherpa-worker.mjs?modulePath';

type Request =
  | { type: 'nano' | 'tts'; dir: string; language: Lang }
  | { type: 'decode'; pcm: Uint8Array }
  | { type: 'generate'; text: string; language: Lang; sid: number; speed: number };

function sherpa() {
  const proc = utilityProcess.fork(workerPath, [], { serviceName: 'Albireo Voice', env: childOptions().env, stdio: 'ignore' });
  const jobs = new Map<number, (reply?: { error?: boolean; result?: unknown }) => void>();
  let id = 0, closed = false;
  function close() {
    if (closed) return;
    closed = true;
    for (const fail of jobs.values()) fail();
    proc.kill();
  }
  proc.on('message', msg => jobs.get(msg.id)?.(msg));
  proc.once('exit', close);
  proc.once('error', close);
  function request<T = void>(message: Request): Promise<T> {
    return new Promise((resolve, reject) => {
      if (closed) return reject(new Error('voice.worker.closed'));
      const key = ++id;
      const timer = setTimeout(close, SYNTHESIS_TIMEOUT_MS);
      jobs.set(key, reply => {
        clearTimeout(timer);
        jobs.delete(key);
        if (reply && !reply.error) resolve(reply.result as T);
        else reject(new Error('voice.worker.failed'));
      });
      proc.postMessage({ id: key, ...message });
    });
  }
  return { request, close, get closed() { return closed; } };
}

type Gpu = Awaited<ReturnType<typeof openGpu>>;
type Sherpa = ReturnType<typeof sherpa>;

/** マイクを止めてもモデルは次の発話に使う。休止が続いたら解放する。 */
export class Engines {
  private recognition?: Gpu;
  private speechCpu?: Gpu;   // GPU の無い Windows の Nano Q8（speech.cpp の CPU）
  private cpu?: Sherpa;
  private speaker?: Sherpa;
  private language?: Lang;
  private mode?: string;
  private generation = 0;
  private opening?: Promise<void>;
  private loading?: Promise<void>;
  private disposed = false;
  private gpuMissing = false;

  get sttReady() { return !!this.recognition || !!this.speechCpu || (!!this.cpu && !this.cpu.closed); }
  get ttsReady() { return !!this.speaker && !this.speaker.closed; }
  /** 選ばれた GPU モデル（2B）がまだ無く、Nano で代用している。裏で取得させたい */
  get wantsModelDownload() { return this.gpuMissing; }

  openTts() {
    if (this.ttsReady) return Promise.resolve();
    return this.loading ??= this.loadTts().finally(() => { this.loading = undefined; });
  }

  private async loadTts() {
    const dir = await modelPath(tts);
    if (!dir || this.disposed) throw new Error('voice.tts.missing');
    const worker = sherpa();
    try {
      await worker.request({ type: 'tts', dir, language: 'en' });
      if (this.disposed) worker.close();
      else this.speaker = worker;
    } catch (error) { worker.close(); throw error; }
  }

  openStt(lang: Lang) {
    const model = recognitionModel();
    if (this.language === lang && this.mode === model.id) {
      if (this.opening) return this.opening;
      if (this.sttReady) return Promise.resolve();
    }
    this.stopStt();
    this.language = lang;
    this.mode = model.id;
    const gen = this.generation;
    return this.opening = this.loadStt(gen, lang, model === gpu).finally(() => {
      if (gen === this.generation) this.opening = undefined;
    });
  }

  private async loadStt(gen: number, language: Lang, useGpu: boolean) {
    this.gpuMissing = false;
    const model = useGpu ? gpu : nano;
    const dir = await modelPath(model);
    const gguf = model.files[0].file.endsWith('.gguf');
    if (useGpu) {
      const exe = gguf ? await speechPath() : undefined;
      if (gen !== this.generation) return;
      if (!dir || !gguf || !exe) {
        // 選ばれた 2B がまだ無い（または実行ファイルが無い）。Nano があればそれで聞き取りを続け、2B の取得は裏で進める。
        // Nano も無ければ取得が終わるまで待つ（取り直しの知らせを出す）
        try {
          await this.loadStt(gen, language, false);
        } catch {
          throw new Error('voice.stt.missing');
        }
        if (gen === this.generation) this.gpuMissing = true;
        return;
      }
      const file = join(dir, model.files[0].file);
      const worker = await openGpu(exe, file).catch(() => null);
      if (worker) {
        if (gen !== this.generation) await worker.stop();
        else this.recognition = worker;
        return;
      }
      // GPU の worker を開けなければ CPU の Nano に替える（Windows は GGUF、Mac は ONNX）
      if (gen === this.generation) await this.loadStt(gen, language, false);
      return;
    }
    if (dir && gguf && gen === this.generation) {
      const exe = await speechPath();
      if (exe) {
        const worker = await openCpu(exe, join(dir, model.files[0].file), STT_THREADS).catch(() => null);
        if (worker) {
          if (gen !== this.generation) await worker.stop();
          else this.speechCpu = worker;
          return;
        }
      }
    }
    if (gguf || !dir || gen !== this.generation) throw new Error('voice.nano.missing');
    const worker = sherpa();
    try {
      await worker.request({ type: 'nano', dir, language });
      if (gen !== this.generation) worker.close();
      else this.cpu = worker;
    } catch (error) { worker.close(); throw error; }
  }

  async transcribe(pcm: Buffer, _kind: string, { signal, language }: { signal: AbortSignal; language: Lang }) {
    const started = Date.now();
    const gen = this.generation;
    signal.throwIfAborted();
    if (this.recognition) {
      const worker = this.recognition;
      try {
        const { text } = await worker.request(pcm, { signal, language });
        return { text, model: gpu.id, tookMs: Date.now() - started };
      } catch {
        signal.throwIfAborted();
        if (worker === this.recognition) {
          this.recognition = undefined;
          void worker.stop();
          this.opening = this.loadStt(gen, language, false).finally(() => {
            if (gen === this.generation) this.opening = undefined;
          });
        }
      }
    }
    await this.openStt(language);
    signal.throwIfAborted();
    if (gen !== this.generation) throw new Error('voice.nano.unavailable');
    if (this.speechCpu) {
      const worker = this.speechCpu;
      try {
        const { text } = await worker.request(pcm, { signal, language });
        return { text, model: nano.id, tookMs: Date.now() - started };
      } catch (error) {
        // 壊れた worker は捨てて、次の読みで開き直す
        if (worker === this.speechCpu) {
          this.speechCpu = undefined;
          void worker.stop();
        }
        throw error;
      }
    }
    if (!this.cpu) throw new Error('voice.nano.unavailable');
    const text = await this.cpu.request<string>({ type: 'decode', pcm });
    return { text, model: nano.id, tookMs: Date.now() - started };
  }

  async synthesize(text: string, settings: Settings, signal: AbortSignal, onChunk: (bytes: Uint8Array) => void) {
    await this.openTts();
    const { character, call } = settings;
    // 英語で話しかけても、日本語で返事が来る場合がある。
    const lang = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(text) ? 'ja' : settings.lang;
    const { sid, speed } = speechOptions(character.voice, call.speed);
    let bytes = 0;
    for (const part of lang === 'ja' ? speechParts(text).map(reading) : [text]) {
      signal.throwIfAborted();
      const audio = await this.speaker!.request<Uint8Array>({ type: 'generate', text: part, language: lang, sid, speed });
      signal.throwIfAborted();
      bytes += audio.length;
      onChunk(audio);
    }
    if (!bytes) throw new Error('voice.tts.empty');
    return { audioMs: bytes / 48 };
  }

  stopStt() {
    this.generation++;
    this.opening = undefined;
    void this.recognition?.stop();
    void this.speechCpu?.stop();
    this.cpu?.close();
    this.recognition = this.speechCpu = this.cpu = undefined;
  }

  /** 窓を閉じたときなどに、マイクと読み上げを手放す（モデルは次の open で読み直せる。終了ではない） */
  reset() {
    this.stopStt();
    this.speaker?.close();
    this.speaker = undefined;
  }

  close() {
    this.disposed = true;
    this.reset();
  }
}
