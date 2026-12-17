import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { AgentError, cliError, type Turn } from './turn';
import { codex } from './codex';
import { openCode } from './opencode';
import { findExecutable, searchDirs } from './claude-path';

function executable(name: string): string {
  if (process.platform !== 'win32') return findExecutable(name) ?? name;
  const names = [name + '.exe'];
  if (name === 'opencode') names.push('node_modules/@opencode/cli/bin/opencode.exe');
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(isAbsolute)) {
    for (const file of names) if (existsSync(join(dir, file))) return join(dir, file);
  }
  throw new AgentError('net');
}

// 同時に送る要求は 1 件。返答を待つ間にも、本文の通知と道具の要求が届く。
interface Packet {
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: unknown;
}
export interface Rpc {
  send(packet: Packet): void;
  request(method: string, params: object): Promise<Record<string, unknown>>;
  receive(): Promise<Packet>;
  onEvent(packet: Packet): Promise<void>;
}

export async function runCli(turn: Turn) {
  turn.signal.throwIfAborted();
  const acp = turn.profile.kind === 'opencode';
  if (!turn.key) throw new AgentError('noKey');
  const file = executable(acp ? 'opencode' : 'codex');
  const dir = await mkdtemp(join(tmpdir(), 'albireo-agent-'));
  // ログイン済みの設定・拡張や、ほかの接続先の鍵を継承しない。
  const env: NodeJS.ProcessEnv = {
    HOME: dir, USERPROFILE: dir, APPDATA: dir, LOCALAPPDATA: dir, TEMP: dir, TMP: dir,
    XDG_CONFIG_HOME: dir, XDG_CACHE_HOME: dir, XDG_DATA_HOME: dir, XDG_STATE_HOME: dir,
  };
  for (const name of ['PATH', 'SystemRoot', 'ComSpec', 'PATHEXT', 'LANG']) env[name] = process.env[name];
  // Mac の GUI 起動でも codex・opencode の中身（/usr/bin/env node など）が見つかるように、探した場所を PATH にも足す
  if (process.platform === 'darwin') env.PATH = searchDirs().join(delimiter);
  const signal = AbortSignal.any([turn.signal, AbortSignal.timeout(90_000)]);
  try {
    if (acp) {
      env.OPENROUTER_API_KEY = turn.key;
      env.OPENCODE_DB = join(dir, 'session.db');
      await writeFile(join(dir, 'opencode.json'), JSON.stringify({
        model: 'openrouter/' + turn.profile.model,
        // 内蔵のシェルとファイル操作は無効化し、追加の承認要求は ACP 側で断る。
        permissions: [
          { action: '*', resource: '*', effect: 'ask' },
          ...['read', 'edit', 'glob', 'grep', 'shell', 'subagent', 'skill', 'question', 'webfetch',
            'websearch', 'generate_image', 'external_directory'].map(action => ({ action, resource: '*', effect: 'deny' })),
          { action: 'albireo_*', resource: '*', effect: 'allow' },
        ],
      }));
    } else {
      env.CODEX_HOME = dir;
      env.OPENAI_API_KEY = turn.key;
    }
    signal.throwIfAborted();
    const child = spawn(file, [acp ? 'acp' : 'app-server'], {
      windowsHide: true, cwd: dir, env, stdio: ['pipe', 'pipe', 'ignore'],
    });
    const closed = new Promise<void>(resolve => child.once('close', () => resolve()));
    const stop = () => { if (!child.killed) child.kill(); };
    child.on('error', () => child.stdout.destroy());
    child.stdin.on('error', stop);
    signal.addEventListener('abort', stop, { once: true });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let id = 0;
    const rpc: Rpc = {
      send(packet) {
        signal.throwIfAborted();
        child.stdin.write(JSON.stringify(acp ? { jsonrpc: '2.0', ...packet } : packet) + '\n');
      },
      async receive() {
        const line = await lines.next();
        signal.throwIfAborted();
        if (line.done) throw new AgentError('net');
        return JSON.parse(line.value);
      },
      async request(method, params) {
        rpc.send({ id: ++id, method, params: { ...params } });
        while (true) {
          const packet = await rpc.receive();
          if (packet.method) await rpc.onEvent(packet);
          else if (packet.id === id) {
            if (packet.error) throw cliError(packet.error);
            return packet.result ?? {};
          }
        }
      },
      async onEvent(packet) {
        if (packet.id != null) rpc.send({ id: packet.id, error: { code: -32601, message: 'Unsupported request' } });
      },
    };
    let answered = false;
    try {
      await (acp ? openCode : codex)({
        ...turn, signal, delta(text) {
          if (text) { answered = true; turn.delta(text); }
        },
      }, rpc, dir);
      if (!answered) throw new AgentError('net');
    } finally {
      signal.removeEventListener('abort', stop);
      stop();
      await closed;
    }
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}
