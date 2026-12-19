import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { existsSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { runCli } from '../../../src/main/agents/cli';
import { connect, profiles } from '../../../src/main/agents/connections';
import { createSteers } from '../../../src/main/agents/steer';
import type { Turn } from '../../../src/main/agents/turn';

const spawn = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ spawn }));
vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, existsSync: (p: string) => /(?:agy|devin|grok|copilot)\.exe$/.test(p) || fs.existsSync(p) };
});
// Windows は上の existsSync の差し替えで CLI が見つかる。Mac などでは PATH を探さずに偽の実行ファイルのパスを返す（この試験は CLI の有無ではなく会話の流れを見る）
vi.mock('../../../src/main/agents/claude-path', async importOriginal => {
  const real = await importOriginal<typeof import('../../../src/main/agents/claude-path')>();
  return { ...real, findExecutable: (name: string, ...rest: unknown[]) =>
    process.platform === 'win32' ? real.findExecutable(name, ...(rest as [NodeJS.ProcessEnv, NodeJS.Platform])) : `/fake-bin/${name}` };
});
vi.mock('../../../src/main/store/secrets', () => ({ getSecret: (name: string) => process.env[name] }));
afterEach(() => { vi.unstubAllEnvs(); spawn.mockReset(); });

type Kind = 'antigravity' | 'devin' | 'grok' | 'copilot';

function setup(kind: Kind, model = '') {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), killed: false,
    kill() { child.killed = true; child.stdout.end(); child.emit('close'); },
  });
  spawn.mockReturnValue(child);
  const turn: Turn = {
    profile: { id: kind, kind, label: kind, model, level: 3, enabled: true },
    signal: AbortSignal.timeout(5000), key: '', system: 'instructions',
    prompt: 'hello', images: [], onSession: vi.fn(), onContext: vi.fn(),
    tools: [{ name: 'test_time', description: 'time', inputSchema: { type: 'object' }, run: async () => '' }],
    delta: vi.fn(), runTool: vi.fn(async () => ({ parts: [{ type: 'text' as const, text: '14:38' }] })),
  };
  function send(packet: object) { child.stdout.write(JSON.stringify(packet) + '\n'); }
  return { turn, child, send };
}

// ACP の流れ（initialize → session/new → モード → session/prompt → 通知・承認）を確かめる。3 つとも同じ口を使う
function script(child: PassThrough, send: (p: object) => void, kind: Kind, calls: any[], opened: string[] = ['session/new']) {
  let url = '', permission: unknown;
  child.on('data', async chunk => {
    const packet = JSON.parse(chunk.toString());
    calls.push(packet);
    const { id, method, params, result } = packet;
    if (result !== undefined) { if (id === 99) permission = result; return; }
    if (method === 'initialize') send({ jsonrpc: '2.0', id, result: {} });
    if (['session/new', 'session/resume', 'session/load'].includes(method) && !opened.includes(method)) {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
      return;
    }
    // load は前の会話を通知で流し直す（本文として出さない）
    if (method === 'session/load') send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '前の返事' } } } });
    if (['session/new', 'session/resume', 'session/load'].includes(method)) {
      url = params.mcpServers[0].url;
      send({ jsonrpc: '2.0', id, result: {
        sessionId: 's',
        configOptions: [
          { id: 'model', category: 'model', currentValue: '', options: [{ value: 'model' }] },
          { id: 'mode', category: 'mode', currentValue: 'ask', options: [{ value: 'bypass' }, { value: 'ask' }] },
          { id: 'allow_all', category: 'permissions', currentValue: 'off', options: [{ value: 'off' }, { value: 'auto' }, { value: 'on' }] },
        ],
      } });
    }
    if (method === 'session/set_config_option' || method === 'session/set_mode') send({ jsonrpc: '2.0', id, result: {} });
    if (method === 'session/prompt') {
      send({ jsonrpc: '2.0', id: 99, method: 'session/request_permission', params: { sessionId: 's', options: [
        { optionId: 'no', kind: 'reject_once' }, { optionId: 'yes', kind: 'allow_always' },
      ] } });
      const res = await fetch(url, { method: 'POST', body: JSON.stringify({ id: 1, method: 'tools/call', params: { name: 'test_time', arguments: {} } }) });
      const { result: tool } = await res.json() as { result?: { content: { text: string }[] } };
      const text = tool?.content[0].text;
      if (kind === 'grok') send({ jsonrpc: '2.0', method: '_x.ai/session_notification', params: { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
      else send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
      send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
    }
  });
  return { permission: () => permission };
}

it.each([
  ['antigravity', ['acp', '--add-dir', expect.any(String), '--dangerously-skip-permissions'], 'model'],
  ['devin', ['acp'], 'model'],
  ['grok', ['agent', '--model', 'model', 'stdio'], null],
  ['copilot', ['--acp', '--stdio', '--no-auto-update'], 'model'],
] as const)('%s は CLI のログインで起動し、道具を MCP で渡し、承認をすべて通す', async (kind, args, modelOption) => {
  const { child, turn, send } = setup(kind, 'model');
  vi.stubEnv('FIREWORKS_API_KEY', 'must-not-leak');
  const calls: any[] = [];
  const s = script(child.stdin, send, kind, calls);
  await runCli(turn);
  const [, spawnArgs, { env, cwd }] = spawn.mock.calls[0];
  expect(spawnArgs).toEqual(args);
  expect(cwd).toBe(process.env.USERPROFILE || process.env.HOME);
  expect(env.FIREWORKS_API_KEY).toBeUndefined();
  const newSession = calls.find(p => p.method === 'session/new');
  expect(newSession.params.mcpServers[0].type).toBe('http');
  if (modelOption) expect(calls.find(p => p.method === 'session/set_config_option')?.params).toMatchObject({ configId: modelOption, value: 'model' });
  if (kind === 'grok') expect(calls.find(p => p.method === 'session/set_mode')?.params).toMatchObject({ modeId: 'bypassPermissions' });
  if (kind === 'copilot') {
    // 人と対話するクライアントとして承認を聞く印。全許可は mode: agent + allow_all: on で送る
    expect(calls.find(p => p.method === 'initialize').params.clientCapabilities)
      .toEqual({ _meta: { 'github.com/copilot': { interactive: true } } });
    expect(calls.find(p => p.method === 'session/set_config_option' && p.params.configId === 'mode')?.params.value)
      .toMatch(/#agent$/);
    expect(calls.find(p => p.method === 'session/set_config_option' && p.params.configId === 'allow_all')?.params.value).toBe('on');
  }
  expect(s.permission()).toEqual({ outcome: { outcome: 'selected', optionId: 'yes' } });
  expect(turn.runTool).toHaveBeenCalledExactlyOnceWith('test_time', {});
  expect(turn.delta).toHaveBeenCalledExactlyOnceWith('14:38');
  expect(child.killed).toBe(true);
});

it.each([
  ['grok', ['session/resume'], 'session/resume'],
  ['devin', ['session/load'], 'session/load'],
  ['antigravity', ['session/new'], 'session/new'],
  ['copilot', ['session/load'], 'session/load'],
] as const)('%s は前の回の会話を session/resume・session/load で続け、開けなければ新しく始めて引き継ぐ', async (kind, opened, used) => {
  const { child, turn, send } = setup(kind, 'model');
  const calls: any[] = [];
  script(child.stdin, send, kind, calls, [...opened]);
  await runCli({ ...turn, prompt: '引き継ぎの文', resume: { id: 's', prompt: '続けて', images: [] } });
  const tried = calls.filter(p => ['session/resume', 'session/load', 'session/new'].includes(p.method));
  expect(tried.at(-1).method).toBe(used);
  if (used !== 'session/new') expect(tried.at(-1).params).toMatchObject({ sessionId: 's', cwd: expect.any(String) });
  const text = calls.find(p => p.method === 'session/prompt').params.prompt[0].text;
  expect(text).toContain(used === 'session/new' ? '引き継ぎの文' : '続けて');
  expect(turn.onSession).toHaveBeenCalledWith('s');
  // load が流し直した前の会話は、本文に出さない
  expect(turn.delta).toHaveBeenCalledExactlyOnceWith('14:38');
});

it('ログイン型のエージェントは鍵なしで接続できる', async () => {
  const signal = new AbortController().signal;
  for (const kind of ['antigravity', 'devin', 'copilot', 'grok'] as const) {
    const [agent] = profiles([{ id: `login-${kind}`, kind, label: kind, model: '', level: 3, enabled: true }]);
    await expect(connect(agent, signal)).resolves.toMatchObject({ key: '', profile: { kind } });
  }
});

it('Copilot は走っている回への途中送信を _session/steering で差し込み、injected の応答で渡ったものにする。usage_update は会話の大きさになる', async () => {
  const { child, turn, send } = setup('copilot', 'model');
  const delivered: string[] = [];
  const steers = createSteers(item => delivered.push(item.text));
  const onTool = vi.fn();
  let prompt: any, steering: any;
  child.stdin.on('data', chunk => {
    const packet = JSON.parse(chunk.toString());
    const { id, method, params } = packet;
    if (method === 'initialize') send({ jsonrpc: '2.0', id, result: {} });
    if (method === 'session/new') send({ jsonrpc: '2.0', id, result: { sessionId: 's', configOptions: [
      { id: 'model', category: 'model', currentValue: 'model', options: [{ value: 'model' }] },
    ] } });
    if (method === 'session/set_config_option') send({ jsonrpc: '2.0', id, result: {} });
    if (method === 'session/prompt') {
      prompt = packet;
      // 道具の始まりと終わり・会話の大きさ。返事はまだ返さない（途中送信を待つ）
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'シェル', rawInput: { command: 'ls' } } } });
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', content: { type: 'text', text: 'ok' } } } });
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'usage_update', used: 1234, size: 128000 } } });
    }
    if (method === '_session/steering') {
      steering = packet;
      send({ jsonrpc: '2.0', id, result: { outcome: 'injected' } });
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'OK' } } } });
      send({ jsonrpc: '2.0', id: prompt.id, result: { stopReason: 'end_turn' } });
    }
  });
  const running = runCli({ ...turn, steers, onTool });
  await vi.waitFor(() => expect(prompt).toBeDefined());
  steers.push({ id: 'st1', text: '足し', via: 'voice' });
  await running;
  expect(steering.params).toEqual({ sessionId: 's', prompt: [{ type: 'text', text: '足し' }] });
  expect(delivered).toEqual(['足し']);
  expect(turn.onContext).toHaveBeenCalledWith(1234);
  expect(onTool.mock.calls).toEqual([
    ['t1', 'シェル', 'start', { command: 'ls' }],
    ['t1', '', 'end', 'ok'],
  ]);
  expect(turn.delta).toHaveBeenCalledExactlyOnceWith('OK');
  expect(steers.sealed).toBe(true);
});

it('Copilot のモデルが選択肢に無ければ送らずに model の誤りにする（次の候補へ進める）', async () => {
  const { child, turn, send } = setup('copilot', 'unknown-model');
  const calls: any[] = [];
  child.stdin.on('data', chunk => {
    const packet = JSON.parse(chunk.toString());
    calls.push(packet);
    if (packet.method === 'initialize') send({ jsonrpc: '2.0', id: packet.id, result: {} });
    if (packet.method === 'session/new') send({ jsonrpc: '2.0', id: packet.id, result: { sessionId: 's', configOptions: [
      { id: 'model', category: 'model', currentValue: 'model', options: [{ value: 'model' }, { value: 'other' }] },
    ] } });
  });
  await expect(runCli(turn)).rejects.toMatchObject({ reason: 'model' });
  expect(calls.some(p => p.method === 'session/set_config_option' && p.params.configId === 'model')).toBe(false);
  expect(calls.some(p => p.method === 'session/prompt')).toBe(false);
  expect(child.killed).toBe(true);
});

it('カスタムの接続先（独自の URL と鍵の名前）は Pleiad Agent で使う。組み込みの鍵を独自の URL に渡さない', async () => {
  vi.stubEnv('CUSTOM_AB12_API_KEY', 'custom-key');
  const [custom] = profiles([{ id: 'custom-1', kind: 'openai-compatible', name: '社内の API', label: 'Pleiad Agent · 社内の API', model: 'qwen3-coder-480b', baseUrl: 'https://llm.example.com/v1/', secretRef: 'CUSTOM_AB12_API_KEY', level: 3, enabled: true }]);
  const signal = new AbortController().signal;
  await expect(connect(custom, signal)).resolves.toMatchObject({ key: 'custom-key', profile: { baseUrl: 'https://llm.example.com/v1', secretRef: 'CUSTOM_AB12_API_KEY', name: '社内の API' } });
  // 保存前の鍵で確かめるときは、保存先ではなく渡した値を使う
  await expect(connect(custom, signal, 'other-key')).resolves.toMatchObject({ key: 'other-key' });
  await expect(connect({ ...custom, secretRef: 'OPENAI_API_KEY' }, signal)).rejects.toMatchObject({ reason: 'key' });
  // 組み込みの鍵の URL は、その接続先の口にそろえる（以前の Anthropic の URL も読める）
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-only');
  await expect(connect({ ...custom, secretRef: 'ANTHROPIC_API_KEY', baseUrl: 'https://api.anthropic.com' }, signal))
    .resolves.toMatchObject({ profile: { baseUrl: 'https://api.anthropic.com/v1' } });
  // Fireworks の空のモデルは既定のモデル（一覧を読まない）
  vi.stubEnv('FIREWORKS_API_KEY', 'test-only');
  await expect(connect({ ...custom, secretRef: 'FIREWORKS_API_KEY', baseUrl: undefined, model: '' }, signal))
    .resolves.toMatchObject({ profile: { model: 'accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast', baseUrl: 'https://api.fireworks.ai/inference/v1' } });
  expect(existsSync).toBeDefined();
});
