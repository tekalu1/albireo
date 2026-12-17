// speech.cpp の worker（worker protocol 4）を子プロセスで動かし、1 回ずつ文字起こしする。
// アプリ（src/main/voice/stt-speech.mjs）と同じ JSON Lines のやり取り。計測用に device は gpu / cpu / auto をそのまま渡せる。
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';

const SEND_BYTES = 64 * 1024;
const LOAD_MS = 180_000;      // 初回のモデル読み込み・シェーダー作成の上限（ドライバーの都合で 30 秒ほど掛かることがある）
const REQUEST_MS = 60_000;    // 1 回の読みの上限（CPU で 2B を測るときに長めに取る）
const EXIT_MS = 3000;         // 入力を閉じてから終わるまで待つ
const STDERR_LINES = 20;      // 失敗の理由に添える stderr の行数

export function createSpeechCpp({ name, model, device = 'auto', threads, options = {}, binary = process.env.ALBIREO_BENCH_SPEECH || 'speech' }) {
  const args = ['worker', model, '--device', device, '--no-warmup'];
  if (threads) args.push('--threads', String(threads));
  const child = spawn(binary, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const stderr = [];
  child.stderr.on('data', (chunk) => { stderr.push(String(chunk)); if (stderr.length > STDERR_LINES) stderr.shift(); });
  const tail = () => stderr.join('').trim().split('\n').slice(-3).join(' | ');
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = new Map();
  let closed = false;
  let readyResolve, readyReject;
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  ready.catch(() => {});

  function failAll(error) {
    readyReject(error);
    for (const job of pending.values()) job.reject(error);
    pending.clear();
  }

  child.once('error', (error) => {
    failAll(new Error(`speech を起動できない（${binary}）: ${error.message}。--speech か環境変数 ALBIREO_BENCH_SPEECH で speech.cpp の実行ファイルを指定する`));
  });
  child.once('close', () => {
    lines.close();
    if (!closed) failAll(new Error(`speech worker が途中で終わった${tail() ? ': ' + tail() : ''}`));
  });

  lines.on('line', (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { failAll(new Error('speech worker の出力が JSON でない')); return; }
    if (msg.type === 'ready') { readyResolve(msg); return; }
    if (msg.type === 'fatal') { failAll(new Error(`speech worker の起動に失敗: ${msg.error?.code ?? ''} ${msg.error?.message ?? ''}`.trim())); return; }
    const job = pending.get(msg.id);
    if (!job) return;
    if (msg.type === 'progress') { job.touch(); return; }
    pending.delete(msg.id);
    if (msg.type === 'end') job.resolve(msg);
    else job.reject(new Error(`speech worker が失敗: ${msg.type} ${JSON.stringify(msg.error ?? {})}`));
  });

  const loadTimer = setTimeout(() => failAll(new Error(`speech worker が ${LOAD_MS}ms 以内に ready にならない`)), LOAD_MS);
  loadTimer.unref?.();
  ready.then(() => clearTimeout(loadTimer), () => clearTimeout(loadTimer));

  async function transcribe(pcm, { language } = {}) {
    await ready;
    if (closed) throw new Error('speech worker は閉じている');
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      let timer;
      const touch = () => { clearTimeout(timer); timer = setTimeout(() => { pending.delete(id); reject(new Error(`speech worker が ${REQUEST_MS}ms 以内に答えない`)); }, REQUEST_MS); };
      touch();
      let started = 0;
      pending.set(id, {
        touch,
        resolve: (msg) => { clearTimeout(timer); resolve({ text: msg.text ?? '', stop: msg.stop, ms: performance.now() - started }); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      for (let at = 0, seq = 0; at < pcm.length; at += SEND_BYTES, seq++) {
        child.stdin.write(JSON.stringify({ type: 'chunk', id, seq, pcm: pcm.subarray(at, at + SEND_BYTES).toString('base64') }) + '\n');
      }
      started = performance.now();
      child.stdin.write(JSON.stringify({ type: 'transcribe', id, sample_rate: 16000, language, ...options }) + '\n');
    });
  }

  async function close() {
    if (closed) return;
    closed = true;
    const done = new Promise(resolve => child.once('close', resolve));
    child.stdin.end();
    const killer = setTimeout(() => child.kill('SIGKILL'), EXIT_MS);
    killer.unref?.();
    await done;
    clearTimeout(killer);
  }

  return { name, transcribe, close };
}
