// CLI の 1 行 1 JSON の JSON-RPC（Codex の app-server・agy acp）を、状態の確認・モデルの一覧・ログインのためだけに短く使う口。
// 会話の回（cli.ts の Rpc）とは別。子は cliEnv（その PC のログインのまま・Albireo の鍵は渡さない）で起こす。
import { spawn, type ChildProcess } from 'node:child_process';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { cliEnv } from './claude-path';

type Packet = { id?: number | string; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: unknown };

export class RpcError extends Error {
  constructor(readonly detail: unknown) { super('rpc'); }
}

export interface StdioRpc {
  request(method: string, params: object, timeoutMs: number): Promise<Record<string, unknown>>;
  notify(method: string, params?: object): void;
  /** 通知（id の無い method）を聞く。外す関数を返す */
  onNotify(fn: (method: string, params: Record<string, unknown>) => void): () => void;
  /** 子が終わった（落ちた・止めた） */
  readonly closed: Promise<void>;
  close(): void;
}

/** jsonrpc は ACP（agy acp・copilot --acp）なら true。Codex の app-server は jsonrpc の印を付けない（cli.ts と同じ）。env は既定で cliEnv（差し替えは Copilot のログインの見分けだけ） */
export function startRpc(file: string, args: string[], { jsonrpc, env = cliEnv() }: { jsonrpc: boolean; env?: NodeJS.ProcessEnv }): StdioRpc {
  const child: ChildProcess = spawn(file, args, { windowsHide: true, cwd: homedir(), env, stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map<number, { resolve(v: Record<string, unknown>): void; reject(e: unknown): void }>();
  const listeners = new Set<(method: string, params: Record<string, unknown>) => void>();
  let seq = 0;
  let ended = false;
  const closed = new Promise<void>(resolve => {
    const end = () => {
      if (ended) return;
      ended = true;
      for (const { reject } of pending.values()) reject(new RpcError('closed'));
      pending.clear();
      resolve();
    };
    child.once('close', end);
    child.once('error', end);
  });
  const write = (packet: Packet) => {
    if (ended || !child.stdin?.writable) return;
    child.stdin.write(JSON.stringify(jsonrpc ? { jsonrpc: '2.0', ...packet } : packet) + '\n');
  };
  child.stdin?.on('error', () => { /* 終わった子への書き込み。closed で知らせる */ });
  createInterface({ input: child.stdout! }).on('line', line => {
    let packet: Packet;
    try { packet = JSON.parse(line); } catch { return; }
    if (packet.method && packet.id != null) {
      // こちらは答えられない要求（承認など）。会話の回と同じく断る
      write({ id: packet.id, error: { code: -32601, message: 'Unsupported request' } });
    } else if (packet.method) {
      for (const fn of listeners) fn(packet.method, packet.params ?? {});
    } else if (typeof packet.id === 'number' && pending.has(packet.id)) {
      const waiter = pending.get(packet.id)!;
      pending.delete(packet.id);
      if (packet.error) waiter.reject(new RpcError(packet.error));
      else waiter.resolve(packet.result ?? {});
    }
  });
  return {
    request(method, params, timeoutMs) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        if (ended) { reject(new RpcError('closed')); return; }
        const timer = setTimeout(() => { pending.delete(id); reject(new RpcError('timeout')); }, timeoutMs);
        pending.set(id, {
          resolve: v => { clearTimeout(timer); resolve(v); },
          reject: e => { clearTimeout(timer); reject(e); },
        });
        write({ id, method, params: { ...params } });
      });
    },
    notify(method, params) { write({ method, ...(params ? { params: { ...params } } : {}) }); },
    onNotify(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    closed,
    close() { if (!ended) { try { child.kill(); } catch { /* 既に終わっている */ } } },
  };
}
