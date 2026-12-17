import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { AgentError, cliError, type Turn } from './turn';
import { codex } from './codex';
import { openCode } from './opencode';
import { acpSession } from './acp';
import { findExecutable, searchDirs } from './claude-path';

// Pleiad の core/backends/agents.mjs の cli.exe と同じ名前。antigravity は agy、devin・grok はそのまま。
function exeName(kind: Turn['profile']['kind']): string {
  if (kind === 'antigravity') return 'agy';
  if (kind === 'devin') return 'devin';
  if (kind === 'grok') return 'grok';
  if (kind === 'opencode') return 'opencode';
  return 'codex';
}

function executable(name: string): string {
  if (process.platform !== 'win32') {
    const found = findExecutable(name);
    if (!found) throw new AgentError('notInstalled');
    return found;
  }
  const names = [name + '.exe'];
  if (name === 'opencode') names.push('node_modules/@opencode/cli/bin/opencode.exe');
  for (const dir of searchDirs().filter(isAbsolute)) {
    for (const file of names) if (existsSync(join(dir, file))) return join(dir, file);
  }
  throw new AgentError('notInstalled');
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

const LOGIN_KINDS = new Set(['antigravity', 'devin', 'grok']);

export async function runCli(turn: Turn) {
  turn.signal.throwIfAborted();
  const kind = turn.profile.kind;
  const acp = kind !== 'codex';
  const login = LOGIN_KINDS.has(kind);
  if (!login && !turn.key) throw new AgentError('noKey');
  const file = executable(exeName(kind));
  const dir = await mkdtemp(join(tmpdir(), 'albireo-agent-'));
  let env: NodeJS.ProcessEnv;
  if (login) {
    // ログイン型の CLI（agy・devin・grok）は利用者の設定とログインをそのまま使う（閉じ込めない）。
    // Albireo のほかの接続先の鍵は渡さない。
    env = { ...process.env };
    for (const name of ['FIREWORKS_API_KEY', 'OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY']) delete env[name];
    if (process.platform === 'darwin') env.PATH = [process.env.PATH, ...searchDirs()].filter(Boolean).join(delimiter);
  } else {
    // ログイン済みの設定・拡張や、ほかの接続先の鍵は継承しない（設定は一時フォルダーに閉じ込める）。
    // 一方で標準のシェル・ファイル操作が利用者の環境でそのまま動くよう、ホームや一時フォルダーは本物を使う。
    env = { XDG_CONFIG_HOME: dir, XDG_CACHE_HOME: dir, XDG_DATA_HOME: dir, XDG_STATE_HOME: dir };
    for (const name of ['PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'SystemRoot', 'ComSpec', 'PATHEXT', 'LANG']) {
      if (process.env[name] !== undefined) env[name] = process.env[name];
    }
    // Mac の GUI 起動でも codex・opencode の中身（/usr/bin/env node など）が見つかるように、探した場所を PATH にも足す
    if (process.platform === 'darwin') env.PATH = searchDirs().join(delimiter);
  }
  const cwd = homedir();
  // Pleiad の core/backends（codex.mjs など）と同じく、回の全体に期限は置かない。止めるのは人の停止（turn.signal）だけ。
  const signal = turn.signal;
  const customOpen = kind === 'opencode' && !!turn.profile.secretRef && turn.profile.secretRef !== 'OPENROUTER_API_KEY';
  try {
    if (kind === 'opencode') {
      env.OPENCODE_DB = join(dir, 'session.db');
      if (customOpen) {
        // カスタムの接続先（OpenAI 互換）。鍵は環境変数で渡し、設定ファイルには書かない。
        env.ALBIREO_API_KEY = turn.key;
        await writeFile(join(dir, 'opencode.json'), JSON.stringify({
          model: 'albireo/' + turn.profile.model,
          provider: {
            albireo: {
              npm: '@ai-sdk/openai-compatible', name: turn.profile.name || 'Custom',
              options: { baseURL: turn.profile.baseUrl, apiKey: '{env:ALBIREO_API_KEY}' },
              models: { [turn.profile.model]: { name: turn.profile.model } },
            },
          },
          // 標準の道具をすべて許可し、承認は求めない（常に全許可）。
          permissions: [{ action: '*', resource: '*', effect: 'allow' }],
        }));
      } else {
        env.OPENROUTER_API_KEY = turn.key;
        await writeFile(join(dir, 'opencode.json'), JSON.stringify({
          model: 'openrouter/' + turn.profile.model,
          // 標準の道具をすべて許可し、承認は求めない（常に全許可）。
          permissions: [{ action: '*', resource: '*', effect: 'allow' }],
        }));
      }
    } else if (kind === 'codex') {
      env.CODEX_HOME = dir;
      env.OPENAI_API_KEY = turn.key;
    }
    signal.throwIfAborted();
    const args = kind === 'codex' ? ['app-server']
      : kind === 'opencode' ? ['acp']
      : kind === 'antigravity' ? ['acp', '--add-dir', cwd, '--dangerously-skip-permissions']
      : kind === 'devin' ? ['acp']
      : ['agent', ...(turn.profile.model ? ['--model', turn.profile.model] : []), 'stdio'];
    const child = spawn(file, args, {
      windowsHide: true, cwd, env, stdio: ['pipe', 'pipe', 'ignore'],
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
      const run = { ...turn, signal, delta(text: string) { if (text) { answered = true; turn.delta(text); } } };
      if (kind === 'codex') await codex(run, rpc, cwd);
      else if (kind === 'opencode') await openCode(run, rpc, cwd, customOpen ? 'albireo/' + turn.profile.model : undefined);
      else if (kind === 'antigravity') await acpSession(run, rpc, cwd, { model: turn.profile.model || undefined });
      else if (kind === 'devin') await acpSession(run, rpc, cwd, { model: turn.profile.model || undefined, mode: { value: 'bypass' } });
      else await acpSession(run, rpc, cwd, { mode: { modeId: 'bypassPermissions', value: 'bypassPermissions' } });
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
