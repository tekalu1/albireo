import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { homedir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { codex } from '../../../src/main/agents/codex';
import { runCli } from '../../../src/main/agents/cli';
import { connect, loginKind, profiles } from '../../../src/main/agents/connections';
import type { Turn } from '../../../src/main/agents/turn';

const spawn = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ spawn }));
vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, existsSync: (p: string) => /(?:codex|opencode|copilot)\.exe$/.test(p) || fs.existsSync(p) };
});
// Windows は上の existsSync の差し替えで CLI が見つかる。Mac などでは PATH を探さずに偽の実行ファイルのパスを返す（この試験は CLI の有無ではなく会話の流れを見る）
vi.mock('../../../src/main/agents/claude-path', async importOriginal => {
  const real = await importOriginal<typeof import('../../../src/main/agents/claude-path')>();
  return { ...real, findExecutable: (name: string, ...rest: unknown[]) =>
    process.platform === 'win32' ? real.findExecutable(name, ...(rest as [NodeJS.ProcessEnv, NodeJS.Platform])) : `/fake-bin/${name}` };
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
    prompt: 'hello', images: [], onSession: vi.fn(),
    tools: [{ name: 'test_time', description: 'time', inputSchema: { type: 'object' }, run: async () => '' }],
    delta: vi.fn(), runTool: vi.fn(async () => ({ parts: [{ type: 'text' as const, text: '14:38' }] })),
  };
  function send(packet: object) { child.stdout.write(JSON.stringify(packet) + '\n'); }
  return { turn, child, send };
}

it.each([
  ['https://api.openai.com/v1', 'live'],
  ['https://api.fireworks.ai/inference/v1', 'disabled'],
])('Codex は接続先 %s に合わせて Web 検索を設定する', async (baseUrl, search) => {
  const { turn } = setup('codex');
  turn.profile = { ...turn.profile, baseUrl };
  const request = vi.fn().mockResolvedValue({ thread: { id: 'thread' } });
  const receive = vi.fn().mockResolvedValue({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
  await codex(turn, { request, receive, send: vi.fn(), onEvent: vi.fn() }, homedir());
  expect(request).toHaveBeenCalledWith('thread/start', expect.objectContaining({
    config: expect.objectContaining({ web_search: search }),
  }));
});

it('Codex はその PC の設定とログインのまま起動し、Albireo の鍵を渡さず、同じ本文を完了通知で二重に渡さない', async () => {
  const { child, turn, send } = setup('codex');
  vi.stubEnv('OPENROUTER_API_KEY', 'other-key');
  vi.stubEnv('OPENAI_API_KEY', 'other-key');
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
  expect(env.CODEX_HOME).toBe(process.env.CODEX_HOME);
  expect(env.HOME).toBe(process.env.HOME);
  expect(env.OPENAI_API_KEY).toBeUndefined();
  expect(env.OPENROUTER_API_KEY).toBeUndefined();
  expect(JSON.stringify(sent)).not.toContain(turn.key);
  const start = sent.find((p: any) => p.method === 'thread/start') as any;
  expect(start.params).toMatchObject({ cwd: homedir(), approvalPolicy: 'never', sandbox: 'danger-full-access', model: 'model' });
  expect(start.params.modelProvider).toBeUndefined();
  expect(start.params.config).toEqual({ web_search: 'live' });
  expect(start.params.dynamicTools.map((t: any) => t.name)).toEqual(['test_time']);
  // 会話は残す（次の回は thread/resume で続ける）
  expect(start.params).not.toHaveProperty('ephemeral');
  expect(turn.onSession).toHaveBeenCalledWith('thread');
  expect(sent.at(-1)).toMatchObject({ id: 1, result: { contentItems: [{ type: 'inputText', text: '14:38' }] } });
  expect(turn.delta).toHaveBeenCalledExactlyOnceWith('Hello!');
  expect(child.killed).toBe(true);
});

it('Codex は前の回の thread を thread/resume で続け、まだ知らない発言だけを送る。続けられなければ新しく始めて引き継ぐ', async () => {
  for (const ok of [true, false]) {
    const { child, turn, send } = setup('codex');
    const sent: any[] = [];
    child.stdin.on('data', chunk => {
      const packet = JSON.parse(chunk.toString());
      sent.push(packet);
      const { id, method } = packet;
      if (method === 'initialize') send({ id, result: {} });
      if (method === 'thread/resume') send(ok ? { id, result: { thread: { id: 'old' } } } : { id, error: { code: -32600, message: 'no rollout found' } });
      if (method === 'thread/start') send({ id, result: { thread: { id: 'new' } } });
      if (method === 'turn/start') {
        send({ id, result: {} });
        send({ method: 'item/started', params: { item: { type: 'commandExecution', id: 'c1' } } });
        send({ method: 'item/completed', params: { item: { type: 'commandExecution', id: 'c1' } } });
        send({ method: 'item/agentMessage/delta', params: { itemId: 'a', delta: 'OK' } });
        send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
      }
    });
    const onTool = vi.fn();
    await runCli({ ...turn, onTool, prompt: '引き継ぎの文', resume: { id: 'old', prompt: '続けて', images: [] } });
    const resume = sent.find(p => p.method === 'thread/resume');
    expect(resume.params).toMatchObject({ threadId: 'old', excludeTurns: true, baseInstructions: 'instructions' });
    expect(resume.params).not.toHaveProperty('dynamicTools');
    const input = sent.find(p => p.method === 'turn/start').params;
    expect(input.threadId).toBe(ok ? 'old' : 'new');
    expect(input.input[0].text).toBe(ok ? '続けて' : '引き継ぎの文');
    expect(sent.some(p => p.method === 'thread/start')).toBe(!ok);
    expect(turn.onSession).toHaveBeenCalledWith(ok ? 'old' : 'new');
    expect(onTool.mock.calls).toEqual([['c1', 'commandExecution', 'start'], ['c1', 'commandExecution', 'end']]);
  }
});

it('Codex のモデルが空なら渡さない（Codex の既定）', async () => {
  const { child, turn, send } = setup('codex');
  turn.profile.model = '';
  let start: any;
  child.stdin.on('data', chunk => {
    const packet = JSON.parse(chunk.toString());
    if (packet.method === 'initialize') send({ id: packet.id, result: {} });
    if (packet.method === 'thread/start') { start = packet; send({ id: packet.id, result: { thread: { id: 'thread' } } }); }
    if (packet.method === 'turn/start') {
      send({ id: packet.id, result: {} });
      send({ method: 'item/agentMessage/delta', params: { itemId: 'a', delta: 'OK' } });
      send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
    }
  });
  await runCli(turn);
  expect(start.params).not.toHaveProperty('model');
});

it('OpenCode は標準の道具をすべて許可し、追加の承認も自動で通し、登録した道具も呼べる', async () => {
  const { child, turn, send } = setup('opencode');
  turn.profile.model = 'openrouter/anthropic/claude-sonnet-4-5';
  vi.stubEnv('OPENAI_API_KEY', 'other-key');
  vi.stubEnv('OPENROUTER_API_KEY', 'other-key');
  let url = '', model = '';
  let permission: unknown;
  child.stdin.on('data', async chunk => {
    const { id, method, params, result } = JSON.parse(chunk.toString());
    if (result !== undefined) {
      if (id === 99) permission = result;
      return;
    }
    if (method === 'initialize') send({ id, result: {} });
    if (method === 'session/new') {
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
  await runCli(turn);
  const [, args, { env, cwd }] = spawn.mock.calls[0];
  expect(args).toEqual(['acp']);
  expect(cwd).toBe(homedir());
  // OpenCode は自分で設定した接続先のまま（設定・データの置き場を差し替えない）。Albireo の鍵は渡さない
  expect(env.XDG_DATA_HOME).toBe(process.env.XDG_DATA_HOME);
  expect(env.XDG_CONFIG_HOME).toBe(process.env.XDG_CONFIG_HOME);
  expect(env.OPENCODE_DB).toBeUndefined();
  expect(env.OPENROUTER_API_KEY).toBeUndefined();
  expect(env.OPENAI_API_KEY).toBeUndefined();
  expect(permission).toEqual({ outcome: { outcome: 'selected', optionId: 'yes' } });
  // モデルは指定したまま渡す（openrouter/ を足さない・版の書き方を直さない）
  expect(model).toBe('openrouter/anthropic/claude-sonnet-4-5');
  expect(turn.runTool).toHaveBeenCalledExactlyOnceWith('test_time', {});
  expect(turn.delta).toHaveBeenCalledExactlyOnceWith('14:38');
});

it('停止すると応答を待たずに子プロセスを終える', async () => {
  const { child, turn } = setup('codex');
  const controller = new AbortController();
  child.stdin.once('data', () => controller.abort());
  await expect(runCli({ ...turn, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  expect(child.killed).toBe(true);
  expect(turn.delta).not.toHaveBeenCalled();
});

it.each(['claude-code', 'codex', 'opencode', 'antigravity', 'devin', 'copilot', 'grok'] as const)('%s は接続先がなければログインだけで使う', async kind => {
  expect(loginKind(kind)).toBe(true);
  const [agent] = profiles([{ kind, id: kind, label: kind, level: 1, model: '', enabled: true }]);
  const { profile, key } = await connect(agent, new AbortController().signal);
  expect(key).toBe('');
  expect(profile.secretRef).toBeUndefined();
  expect(profile.baseUrl).toBeUndefined();
  expect(spawn).not.toHaveBeenCalled();
});

it('CLI の接続先は鍵を通し、同じ鍵を使う Pleiad Agent と同じ接続先として数える', async () => {
  vi.stubEnv('FIREWORKS_API_KEY', 'test-only');
  const [agent] = profiles([{ kind: 'codex', id: 'cx-fw', label: 'Codex · Fireworks', level: 1, model: '', enabled: true, secretRef: 'FIREWORKS_API_KEY', baseUrl: 'https://api.fireworks.ai/inference/v1' }]);
  const { profile, key } = await connect(agent, new AbortController().signal);
  expect(key).toBe('test-only');
  expect(profile).toMatchObject({ secretRef: 'FIREWORKS_API_KEY', baseUrl: 'https://api.fireworks.ai/inference/v1' });
});

it.each(['antigravity', 'devin'] as const)('%s は接続先を受けない', async kind => {
  const [agent] = profiles([{ kind, id: kind, label: kind, level: 1, model: '', enabled: true, secretRef: 'OPENAI_API_KEY', baseUrl: 'https://api.openai.com/v1' }]);
  await expect(connect(agent, new AbortController().signal)).rejects.toThrow('agent.error.model');
});

it('fireworks の種類は保存の口では受けない（読み替えは設定を読むときだけ）', () => {
  expect(() => profiles([{ kind: 'fireworks', id: 'f', label: 'f', level: 1, model: '', enabled: true }])).toThrow('agent.error.model');
  expect(loginKind('openai-compatible')).toBe(false);
});
