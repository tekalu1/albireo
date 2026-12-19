import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { AgentError, cliError, type Turn } from './turn';
import { codex } from './codex';
import { openCode } from './opencode';
import { copilot } from './copilot';
import { acpSession } from './acp';
import { workDir } from './native';
import { cliEnv, findExecutable, searchDirs } from './claude-path';

// Pleiad の core/backends/agents.mjs の cli.exe と同じ名前。antigravity は agy、devin・grok・copilot はそのまま。
function exeName(kind: Turn['profile']['kind']): string {
  if (kind === 'antigravity') return 'agy';
  if (kind === 'devin') return 'devin';
  if (kind === 'grok') return 'grok';
  if (kind === 'copilot') return 'copilot';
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
  if (name === 'copilot') names.push('node_modules/@github/copilot-win32-x64/copilot.exe', 'node_modules/@github/copilot-win32-arm64/copilot.exe');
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

export async function runCli(turn: Turn) {
  turn.signal.throwIfAborted();
  const kind = turn.profile.kind;
  const acp = kind !== 'codex';
  const file = executable(exeName(kind));
  // CLI のエージェントは、その PC の設定とログインをそのまま使う（Codex は ~/.codex、OpenCode は自分で設定した接続先）。
  // Albireo のほかの接続先の鍵は渡さない（cliEnv）。
  const env = cliEnv();
  const cwd = workDir();
  // Pleiad の core/backends（codex.mjs など）と同じく、回の全体に期限は置かない。止めるのは人の停止（turn.signal）だけ。
  const signal = turn.signal;
  const args = kind === 'codex' ? ['app-server']
    : kind === 'opencode' ? ['acp']
    : kind === 'antigravity' ? ['acp', '--add-dir', cwd, '--dangerously-skip-permissions']
    : kind === 'devin' ? ['acp']
    : kind === 'copilot' ? ['--acp', '--stdio', '--no-auto-update']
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
    // 本文か道具のどちらかがあれば答えた（黙る方針では、道具を使って本文なしで終えることがある）
    const run = {
      ...turn, signal,
      delta(text: string) { if (text) { answered = true; turn.delta(text); } },
      async runTool(name: string, input: unknown) { answered = true; return turn.runTool(name, input); },
      onTool(id: string, name: string, phase: 'start' | 'end', detail?: unknown) {
        answered = true;
        if (detail === undefined) turn.onTool?.(id, name, phase);
        else turn.onTool?.(id, name, phase, detail);
      },
    };
    if (kind === 'codex') await codex(run, rpc, cwd);
    else if (kind === 'opencode') await openCode(run, rpc, cwd);
    else if (kind === 'copilot') await copilot(run, rpc, cwd);
    else if (kind === 'antigravity') await acpSession(run, rpc, cwd, { model: turn.profile.model || undefined });
    else if (kind === 'devin') await acpSession(run, rpc, cwd, { model: turn.profile.model || undefined, mode: { value: 'bypass' } });
    else await acpSession(run, rpc, cwd, { mode: { modeId: 'bypassPermissions', value: 'bypassPermissions' } });
    if (!answered) throw new AgentError('net');
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
    await closed;
  }
}
