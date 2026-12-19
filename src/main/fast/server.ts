import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DECISION_RESPONSE_CHARS, FAST_CONTEXT, FAST_LOAD_MS, FAST_POLL_MS, FAST_THREADS } from '@shared/execution-limits';
import { extractRuntime } from '../voice/downloads';
import { childOptions } from '../voice/stt-speech.mjs';
import type { DecisionPayload, DecisionResult, LocalDecisionRuntime } from './decision';

const host = '127.0.0.1';
function freePort() {
  return new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, host, () => {
      const address = server.address();
      server.close(() => address && typeof address !== 'string' ? resolve(address.port) : reject());
    });
  });
}

export function systemOneBody({ state, questions }: DecisionPayload) {
  if (!Array.isArray(state)) return { state: (state as { task: string }).task, questions };
  const text = state.filter(p => p.type === 'text').map(p => p.text).join('\n');
  const prefix = 'data:image/jpeg;base64,';
  const images = state.filter(p => p.type === 'image_url').map(p => {
    const url: string = p.image_url.url;
    if (!url.startsWith(prefix)) throw new Error('image');
    return url;
  });
  return { state: text, questions, ...(images.length && { images }) };
}

interface Files { dir: string; zip: string; model: string; projector: string; device: string }

export class LocalServer implements LocalDecisionRuntime {
  private child?: ChildProcess;
  private starting?: Promise<boolean>;
  private readonly stopSignal = new AbortController();
  private endpoint?: { url: string; headers: Record<string, string>; signal: AbortSignal };
  private closed = Promise.resolve();

  constructor(private files: Files) {}

  get pid() { return this.child?.pid; }

  start(): Promise<boolean> {
    if (this.endpoint) return Promise.resolve(true);
    if (this.stopSignal.signal.aborted) return Promise.resolve(false);
    return this.starting ??= this.launch().catch(() => false).finally(() => { this.starting = undefined; });
  }

  private async launch() {
    const { dir, zip, model, projector, device } = this.files;
    const staging = await mkdtemp(join(dir, 'server-'));
    const cleanup = () => rm(staging, { recursive: true, force: true }).catch(() => {});
    const exited = new AbortController();
    const signal = AbortSignal.any([this.stopSignal.signal, exited.signal]);
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(FAST_LOAD_MS)]);
    try {
      deadline.throwIfAborted();
      await extractRuntime(zip, staging);
      const port = await freePort();
      deadline.throwIfAborted();
      const key = randomBytes(32).toString('hex');
      const url = 'http://' + host + ':' + port;
      const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
      const exe = join(staging, process.platform === 'win32' ? 'llama-server.exe' : 'llama-server');
      const child = this.child = spawn(exe, [
        '--host', host, '--port', String(port), '--api-key', key, '--model', model, '--mmproj', projector,
        '--device', device, '--n-gpu-layers', '-2', '-np', '1', '--no-warmup',
        '-c', String(FAST_CONTEXT), '-b', String(FAST_CONTEXT), '-ub', String(FAST_CONTEXT),
        '-t', String(FAST_THREADS), '-tb', String(FAST_THREADS),
      ], { ...childOptions(), stdio: 'ignore' });
      child.once('error', () => exited.abort());
      this.closed = new Promise<void>(resolve => child.once('close', () => {
        exited.abort();
        if (this.child === child) {
          this.child = undefined;
          this.endpoint = undefined;
        }
        void cleanup().then(resolve);
      }));
      while (!deadline.aborted) {
        const response = await fetch(url + '/health', { headers, signal: deadline, redirect: 'error' }).catch(() => null);
        await response?.body?.cancel();
        if (response?.ok && !deadline.aborted) {
          this.endpoint = { url, headers, signal };
          return true;
        }
        await delay(FAST_POLL_MS, undefined, { signal: deadline });
      }
    } finally {
      if (!this.endpoint) {
        if (!this.child) await cleanup();
        else { this.child.kill('SIGKILL'); await this.closed; }
      }
    }
    return false;
  }

  async stop() {
    this.stopSignal.abort();
    this.child?.kill('SIGKILL');
    await this.starting;
    await this.closed;
  }

  async decide(payload: DecisionPayload, cancel?: AbortSignal): Promise<DecisionResult> {
    const endpoint = this.endpoint;
    // 起動・再起動を待って音声の区切りを遅らせない。
    if (!endpoint) { void this.start(); return { ok: false, reason: 'unavailable' }; }
    const signal = cancel ? AbortSignal.any([endpoint.signal, cancel]) : endpoint.signal;
    const started = Date.now();
    try {
      const response = await fetch(endpoint.url + '/v1/systemone', {
        method: 'POST', redirect: 'error', headers: endpoint.headers, signal,
        body: JSON.stringify(systemOneBody(payload)),
      });
      const text = await response.text();
      if (!response.ok) return { ok: false, reason: 'http', status: response.status };
      if (text.length > DECISION_RESPONSE_CHARS) return { ok: false, reason: 'bad_response' };
      const { answers } = JSON.parse(text);
      for (const name of Object.keys(payload.questions as object)) {
        const p = answers?.[name]?.noul;
        if (!Number.isFinite(p) || p < 0 || p > 1) return { ok: false, reason: 'bad_response' };
        answers[name].type = 'noul';
      }
      return { ok: true, json: { answers }, ms: Date.now() - started };
    } catch (error) {
      return { ok: false, reason: cancel?.aborted ? 'timeout' : error instanceof SyntaxError ? 'bad_response' : 'network' };
    }
  }
}
