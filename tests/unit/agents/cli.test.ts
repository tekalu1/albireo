import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { runCli } from '../../../src/main/agents/cli';
import { connect, profiles } from '../../../src/main/agents/connections';
import type { Turn } from '../../../src/main/agents/turn';

const spawn = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ spawn }));
vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, existsSync: (p: string) => /(?:codex|opencode)\.exe$/.test(p) || fs.existsSync(p) };
});
vi.mock('../../../src/main/store/secrets', () => ({ getSecret: (name: string) => process.env[name] }));
afterEach(() => { vi.unstubAllEnvs(); spawn.mockReset(); });

function setup(kind: 'codex' | 'opencode') {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), killed: false,
    kill() { child.killed = true; child.stdout.end(); child.emit('close'); },
  });
  spawn.mockReturnValue(child);
  const turn: Turn = {
    profile: { id: kind, kind, label: kind, model: 'model', level: 1, enabled: true },
    signal: AbortSignal.timeout(5000), key: 'only-this-key', system: 'instructions',
    history: [{ id: '1', at: 0, role: 'user', text: 'hello' }], images: [],
    tools: [{ name: 'test_time', description: 'time', inputSchema: { type: 'object' }, run: async () => '' }],
    delta: vi.fn(), runTool: vi.fn(async () => [{ type: 'text' as const, text: '14:38' }]),
  };
  function send(packet: object) { child.stdout.write(JSON.stringify(packet) + '\n'); }
  return { turn, child, send };
}

it('Codex は指定したキーだけで起動し、同じ本文を完了通知で二重に渡さない', async () => {
  const { child, turn, send } = setup('codex');
  vi.stubEnv('OPENROUTER_API_KEY', 'other-key');
  const sent: object[] = [];
  child.stdin.on('data', chunk => {
    const packet = JSON.parse(chunk.toString());
    sent.push(packet);
    const { id, method } = packet;
    if (method === 'initialize') send({ id, result: {} });
    if (method === 'thread/start') send({ id, result: { thread: { id: 'thread' } } });
    if (method === 'turn/start') {
      send({ id, result: {} });
      send({ id: 1, method: 'item/tool/call', params: { tool: 'test_time', arguments: {} } });
    }
    if (packet.result) {
      send({ method: 'item/agentMessage/delta', params: { itemId: 'a', delta: 'Hello!' } });
      send({ method: 'item/completed', params: { item: { type: 'agentMessage', id: 'a', text: 'Hello!' } } });
      send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
    }
  });
  await runCli(turn);
  const [, args, { env, cwd }] = spawn.mock.calls[0];
  expect(args).toEqual(['app-server']);
  expect(cwd).toBe(homedir());
  expect(env.CODEX_HOME).not.toBe(cwd);
  expect(existsSync(env.CODEX_HOME)).toBe(false);
  expect(env.HOME).toBe(process.env.HOME);
  expect(env.OPENAI_API_KEY).toBe(turn.key);
  expect(env.OPENROUTER_API_KEY).toBeUndefined();
  expect(JSON.stringify(sent)).not.toContain(turn.key);
  const start = sent.find((p: any) => p.method === 'thread/start') as any;
  expect(start.params).toMatchObject({ cwd: homedir(), approvalPolicy: 'never', sandbox: 'danger-full-access' });
  expect(start.params.config['features.shell_tool']).toBeUndefined();
  expect(start.params.config.web_search).toBe('live');
  expect(start.params.dynamicTools.map((t: any) => t.name)).toEqual(['test_time']);
  expect(sent.at(-1)).toMatchObject({ id: 1, result: { contentItems: [{ type: 'inputText', text: '14:38' }] } });
  expect(turn.delta).toHaveBeenCalledExactlyOnceWith('Hello!');
  expect(child.killed).toBe(true);
  expect(existsSync(env.CODEX_HOME)).toBe(false);
});

it('OpenCode は標準の道具をすべて許可し、追加の承認も自動で通し、登録した道具も呼べる', async () => {
  const { child, turn, send } = setup('opencode');
  vi.stubEnv('OPENAI_API_KEY', 'other-key');
  let url = '', model = '', config = '';
  let permission: unknown;
  child.stdin.on('data', async chunk => {
    const { id, method, params, result } = JSON.parse(chunk.toString());
    if (result !== undefined) {
      if (id === 99) permission = result;
      return;
    }
    if (method === 'initialize') send({ id, result: {} });
    if (method === 'session/new') {
      config = readFileSync(join(envDir(), 'opencode.json'), 'utf8');
      url = params.mcpServers[0].url;
      expect(params.cwd).toBe(homedir());
      send({ id, result: { sessionId: 's' } });
    }
    if (method === 'session/set_config_option') {
      model = params.value;
      send({ id, result: {} });
    }
    if (method === 'session/prompt') {
      // 承認要求（ACP の session/request_permission）には allow_always を選んで返す。
      send({ id: 99, method: 'session/request_permission', params: { sessionId: 's', options: [
        { optionId: 'no', kind: 'reject_once' }, { optionId: 'yes', kind: 'allow_always' },
      ] } });
      for (const name of ['unknown', 'test_time']) {
        const res = await fetch(url, {
          method: 'POST', body: JSON.stringify({ id: 1, method: 'tools/call', params: { name, arguments: {} } }),
        });
        const { result } = await res.json() as { result?: { content: { text: string }[] } };
        if (result) {
          for (const sessionUpdate of ['agent_thought_chunk', 'agent_message_chunk']) {
            const content = { type: 'text', text: result.content[0].text };
            send({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate, content } } });
          }
        }
      }
      send({ id, result: { stopReason: 'end_turn' } });
    }
  });
  const envDir = () => spawn.mock.calls[0][2].env.XDG_CONFIG_HOME as string;
  await runCli(turn);
  const [, args, { env, cwd }] = spawn.mock.calls[0];
  expect(args).toEqual(['acp']);
  expect(cwd).toBe(homedir());
  expect(env.XDG_DATA_HOME).not.toBe(cwd);
  expect(env.OPENROUTER_API_KEY).toBe(turn.key);
  expect(env.OPENAI_API_KEY).toBeUndefined();
  expect(config).not.toContain(turn.key);
  expect(JSON.parse(config).permissions).toEqual([{ action: '*', resource: '*', effect: 'allow' }]);
  expect(permission).toEqual({ outcome: { outcome: 'selected', optionId: 'yes' } });
  expect(model).toBe('openrouter/model');
  expect(turn.runTool).toHaveBeenCalledExactlyOnceWith('test_time', {});
  expect(turn.delta).toHaveBeenCalledExactlyOnceWith('14:38');
  expect(existsSync(env.XDG_DATA_HOME)).toBe(false);
});

it('停止すると応答を待たずに子プロセスを終える', async () => {
  const { child, turn } = setup('codex');
  const controller = new AbortController();
  child.stdin.once('data', () => controller.abort());
  await expect(runCli({ ...turn, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  expect(child.killed).toBe(true);
  expect(turn.delta).not.toHaveBeenCalled();
});

it.each([
  ['openai-codex', 'codex', 'OPENAI_API_KEY'],
  ['openrouter-opencode', 'opencode', 'OPENROUTER_API_KEY'],
])('旧設定 %s を移し、未設定ならログイン済みでも起動しない', async (id, kind, secretRef) => {
  vi.stubEnv(secretRef, '');
  const [agent] = profiles([{ kind: 'openai-compatible', id, label: id, level: 2, secretRef, model: '', enabled: true }]);
  expect(agent.kind).toBe(kind);
  const signal = new AbortController().signal;
  await expect(connect(agent, signal)).rejects.toMatchObject({ reason: 'noKey' });
  await expect(connect({ ...agent, secretRef: 'FIREWORKS_API_KEY' }, signal)).rejects.toMatchObject({ reason: 'key' });
  expect(spawn).not.toHaveBeenCalled();
});
