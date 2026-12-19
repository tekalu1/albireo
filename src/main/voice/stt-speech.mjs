// Pleiad core/voice/stt-speech.mjs・speech-gpu.mjs（Apache-2.0）から移植。
// 取得・照合は downloads.ts に集約。ここでは照合済みのファイルだけを開く。
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { spawn, execFile } from 'node:child_process';
import { dirname } from 'node:path';
import { promisify } from 'node:util';

/** @returns {{ env: Record<string, string>, shell: boolean, windowsHide: boolean, cwd?: string }} 子プロセスの起動設定。 */
export function childOptions() {
  const env = {};
  // ドライバーがシェーダーのキャッシュを再利用できるようにする。認証情報は引き継がない。
  for (const key of ['SystemRoot', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const options = { env, shell: false, windowsHide: true };
  // Vulkan 版 speech.exe が vulkan-1.dll を読むため、無い PC では Electron 同梱のものを作業フォルダーから読ませる。
  if (process.platform === 'win32') return { ...options, cwd: dirname(process.execPath) };
  return options;
}

const SAMPLE_RATE = 16_000;
const PROTOCOL = 4;
const LOAD_MS = 120_000;      // ドライバー更新などでシェーダーを作り直すと約 30 秒。読み込みの上限
const REQUEST_MS = 5000;      // 1 回の読みの下限。上限は max(これ, 音の長さ)（3 秒の音が GPU で 0.12 秒。実時間より遅い GPU は使えないので Nano に替える）。progress が届く間は延ばす
const EXIT_MS = 3000;         // 入力を閉じて GPU を解放する猶予
const SEND_BYTES = 64 * 1024; // chunk の 1 行あたり
const failure = code => Object.assign(new Error('Cohere 2B STT: ' + code), { code });
const aborted = () => Object.assign(new Error('aborted'), { name: 'AbortError', code: 'aborted' });

function connect(child, device, { loadMs, requestMs, exitMs }, onFailure) {
  const ready = Promise.withResolvers();
  const closed = Promise.withResolvers();
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const queue = [];
  let current, timer, stopped = false, loading = true;
  function deadline(ms) {
    clearTimeout(timer);
    timer = setTimeout(() => fail('timeout'), ms);
  }
  const send = message => child.stdin.write(JSON.stringify(message) + '\n');
  function stop(code = 'stopped') {
    if (stopped) return closed.promise;
    stopped = true;
    clearTimeout(timer);
    const error = failure(code);
    ready.reject(error);
    if (current && !current.cancelled) send({ type: 'cancel', id: current.id });
    for (const job of [current, ...queue]) {
      if (!job) continue;
      job.detach();
      job.reject(job.signal?.aborted ? aborted() : error);
    }
    queue.length = 0;
    current = null;
    child.stdin.end();
    timer = setTimeout(() => child.kill('SIGKILL'), exitMs);
    return closed.promise;
  }
  function fail(code) {
    if (stopped) return;
    stop(code);
    onFailure(code);
  }
  ready.promise.catch(() => {});
  for (const stream of [child, child.stdin, lines]) stream.on('error', () => fail('worker'));
  child.once('close', () => {
    fail('exit');
    clearTimeout(timer);
    lines.close();
    closed.resolve();
  });

  function next() {
    if (stopped || current || !queue.length) return;
    current = queue.shift();
    deadline(current.limitMs);
    const { id, pcm, language } = current;
    let seq = 0;
    for (let at = 0; at < pcm.length; at += SEND_BYTES) {
      send({ type: 'chunk', id, seq: seq++, pcm: pcm.subarray(at, at + SEND_BYTES).toString('base64') });
    }
    send({ type: 'transcribe', id, sample_rate: SAMPLE_RATE, language });
  }
  function request(pcm, { signal, language }) {
    if (stopped) return Promise.reject(failure('stopped'));
    if (signal?.aborted) return Promise.reject(aborted());
    const limitMs = Math.max(requestMs, pcm.length / 2 / SAMPLE_RATE * 1000);
    const job = { ...Promise.withResolvers(), id: randomUUID(), pcm, language, signal, limitMs, detach: () => signal?.removeEventListener('abort', abort) };
    function abort() {
      job.reject(aborted());
      if (current === job) {
        // 終端が来るまで次を送らない
        job.cancelled = true;
        send({ type: 'cancel', id: job.id });
        deadline(job.limitMs);
      } else queue.splice(queue.indexOf(job), 1);
    }
    signal?.addEventListener('abort', abort, { once: true });
    queue.push(job);
    next();
    return job.promise;
  }

  function receive(msg) {
    if (loading) {
      const m = msg.model;
      if (msg.type === 'fatal') return fail(msg.error?.code === 'out_of_memory' ? 'memory' : 'load');
      if (msg.type !== 'ready' || msg.version !== '0.17.0' || msg.protocol !== PROTOCOL ||
          m?.task !== 'recognition' || m.device !== device) return fail('protocol');
      loading = false;
      clearTimeout(timer);
      ready.resolve();
      return;
    }
    const job = current;
    if (!job || msg.id !== job.id) return fail('protocol');
    if (msg.type === 'progress') { deadline(job.limitMs); return; }
    if (!['end', 'error', 'cancelled'].includes(msg.type)) return fail('protocol');
    job.detach();
    clearTimeout(timer);
    current = null;
    if (!job.cancelled) {
      if (msg.type === 'end' && typeof msg.text === 'string') job.resolve({ text: msg.text });
      else job.reject(failure('transcribe'));
    }
    next();
  }
  lines.on('line', line => {
    if (stopped) return;
    try { receive(JSON.parse(line)); }
    catch { fail('protocol'); }
  });
  deadline(loadMs);
  return { ready: ready.promise, request, stop };
}

// GPU の装置を選ぶ。Windows は Vulkan の NVIDIA（空きメモリーの多い順）、Mac は Metal（MTL0）。
export function pickDevice(devices, platform = process.platform) {
  if (platform === 'darwin') return devices.find(d => d.kind === 'gpu' && /^MTL\d+$/.test(d.name));
  return devices
    .filter(d => d.kind === 'gpu' && /^Vulkan[0-9]+$/.test(d.name) && /NVIDIA/i.test(d.description))
    .sort((a, b) => (b.memory_free ?? 0) - (a.memory_free ?? 0))[0];
}

/** CPU の装置（devices --json の kind=cpu。ふつうは "CPU"） */
export function pickCpu(devices) {
  return devices.find(d => d.kind === 'cpu');
}

export async function devices(executable) {
  const { stdout } = await promisify(execFile)(executable, ['devices', '--json'], { ...childOptions(), timeout: 5000 });
  return JSON.parse(stdout).devices;
}

async function openWorker(executable, model, device, extra = []) {
  const child = spawn(executable, ['worker', model, '--device', device, ...extra, '--no-warmup'],
    { ...childOptions(), stdio: ['pipe', 'pipe', 'ignore'] });
  const worker = connect(child, device, { loadMs: LOAD_MS, requestMs: REQUEST_MS, exitMs: EXIT_MS }, () => {});
  await worker.ready;
  return worker;
}

export async function openGpu(executable, model) {
  const best = pickDevice(await devices(executable));
  if (!best) throw failure('no-gpu');
  return openWorker(executable, model, best.name);
}

/** GPU を使わず CPU で動かす（Windows の GPU の無い PC の Nano Q8）。 */
export async function openCpu(executable, model, threads) {
  const best = pickCpu(await devices(executable));
  if (!best) throw failure('no-cpu');
  return openWorker(executable, model, best.name, ['--threads', String(threads)]);
}
