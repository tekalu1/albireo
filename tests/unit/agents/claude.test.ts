import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT } from '@shared/agent';
import { runClaude } from '../../../src/main/agents/claude';
import { availability } from '../../../src/main/agents/connections';
import type { Turn } from '../../../src/main/agents/turn';
import { createSteers } from '../../../src/main/agents/steer';

const { query, server } = vi.hoisted(() => ({ query: vi.fn(), server: vi.fn() }));
vi.mock('../../../src/main/agents/claude-path', () => ({ findClaude: () => 'local/claude.exe', cliPath: (p: string) => p }));
vi.mock('../../../src/main/agents/claude-spawn.ts?modulePath', () => ({ default: 'test' }));
vi.mock('@anthropic-ai/claude-agent-sdk', async importOriginal => {
  const sdk = await importOriginal<typeof import('@anthropic-ai/claude-agent-sdk')>();
  return { ...sdk, query, createSdkMcpServer: server.mockImplementation(sdk.createSdkMcpServer) };
});
const home = vi.hoisted(() => ({ dir: '' }));
vi.mock('node:os', async importOriginal => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => home.dir };
});
home.dir = mkdtempSync(join(tmpdir(), 'albireo-claude-'));
vi.mock('electron', () => ({ app: { getPath: () => home.dir } }));
vi.mock('../../../src/main/computer', () => ({ computerShellEnv: () => null, SERVER_NAME: 'albireo_computer' }));

function turn(): Turn {
  return {
    profile: DEFAULT_AGENT, key: 'test-only', system: 'テスト', signal: new AbortController().signal,
    images: ['data:image/png;base64,YQ=='], prompt: '説明', onSession: vi.fn(),
    tools: [{ name: 'content_open', description: '開く', inputSchema: {
      type: 'object', properties: { name: { type: 'string' } }, required: ['name'],
    }, run: vi.fn() }],
    delta: vi.fn(), runTool: vi.fn(),
  };
}

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

function session(events: unknown[]) {
  const close = vi.fn();
  const messages = (async function* () { yield* events; })();
  query.mockReturnValueOnce(Object.assign(messages, { close }));
  return close;
}

const success = { type: 'result', subtype: 'success', result: 'Hello!' };

it('Claude Code のサーバーは操作結果の文と画像をそのまま渡す', async () => {
  const req = turn();
  req.tools = [{ name: 'left_click', description: 'クリック', inputSchema: { type: 'object', properties: {} }, run: vi.fn() }];
  const text = { type: 'text' as const, text: 'ok' };
  req.runTool = async () => ({ parts: [text, { type: 'image', mime: 'image/png', base64: 'YQ==' }] });
  session([success]);
  await runClaude(req);
  const [tool] = server.mock.calls[0][0].tools;
  expect(tool.name).toBe('left_click');
  expect(await tool.handler({})).toEqual({ content: [text, { type: 'image', mimeType: 'image/png', data: 'YQ==' }] });
});

it.each([
  [{ type: 'assistant', error: 'unknown', message: { content: [{ type: 'text', text: 'API Error: 412 Account is suspended' }] } }, 'billing'],
  [{ type: 'assistant', error: 'billing_error' }, 'payment'],
  [{ type: 'system', subtype: 'api_retry', error_status: 403 }, 'plan'],
] as const)('Fireworks の拒否を %s から取り出し、本文に流さない', async (message, issue) => {
  const req = turn();
  const close = session([message, success]);
  await expect(runClaude(req)).rejects.toMatchObject({ reason: 'billing', message: 'agent.error.' + issue });
  expect(req.delta).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});

it.each([
  { type: 'assistant', error: 'unknown', message: { content: [{ text: 'API Error: 402 billing_error Your Nexus plan’s rolling 5-hour usage cap has been reached.' }] } },
  { type: 'assistant', error: 'billing_error', message: { content: [{ text: 'usage_limit_reached' }] } },
  { type: 'assistant', error: 'billing_error', message: { content: [{ text: 'Rate limit reached' }] } },
  { type: 'assistant', error: 'billing_error', message: { content: [{ text: '利用上限に達しました' }] } },
  { type: 'system', subtype: 'api_retry', error_status: 402, usage_limit: { resets_at: 1234 } },
])('利用上限の印があれば支払い停止にせず直ちに次の候補へ移る（%#）', async message => {
  const req = turn();
  const close = session([message, success]);
  await expect(runClaude(req)).rejects.toMatchObject({ reason: 'limit', message: 'agent.error.limit' });
  expect(req.delta).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});

it('503 は SDK が再試行を待つ前に振り分けへ返す', async () => {
  const req = turn();
  const close = session([{ type: 'system', subtype: 'api_retry', error_status: 503 }, success]);
  await expect(runClaude(req)).rejects.toThrow('agent.error.net');
  expect(req.delta).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});

it.each([
  [undefined, undefined],
  ['https://api.anthropic.com/v1/', undefined],
  ['https://api.anthropic.com', undefined],
  [DEFAULT_AGENT.baseUrl, ['WebSearch']],
  ['https://api.anthropic.com.example.org/v1', ['WebSearch']],
] as const)('Claude Code の接続先 %s に合わせて WebSearch だけを外す', async (baseUrl, excluded) => {
  const req = turn();
  req.profile = { ...req.profile, kind: 'claude-code', baseUrl, secretRef: baseUrl ? 'CUSTOM_API_KEY' : undefined };
  session([success]);
  await runClaude(req);
  const { options } = query.mock.calls[0][0];
  expect(options.tools).toEqual({ type: 'preset', preset: 'claude_code' });
  expect(options.disallowedTools).toEqual(excluded);
});

it('Agent SDK には Claude Code 標準の道具を全部使い、常に全許可で、Albireo の道具も足す。画像と本文を送り、最終文を二重に流さない', async () => {
  const req = turn();
  const close = session([
    ...['こん', 'にちは'].map(text => ({ type: 'stream_event', event: {
      type: 'content_block_delta', delta: { type: 'text_delta', text },
    } })),
    { type: 'result', subtype: 'success', result: 'こんにちは' },
  ]);
  await runClaude(req);
  const { options, prompt } = query.mock.calls.at(-1)![0];
  expect(options.pathToClaudeCodeExecutable).toBe('local/claude.exe');
  // その PC のログインのまま使う（接続先・鍵・モデルの差し替えを渡さない）
  for (const name of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_MODEL', 'OPENROUTER_API_KEY']) {
    expect(options.env[name]).toBeUndefined();
  }
  expect(JSON.stringify(options.env)).not.toContain('test-only');
  expect(options.tools).toEqual({ type: 'preset', preset: 'claude_code' });
  expect(options.allowedTools).toBeUndefined();
  expect(options.permissionMode).toBe('bypassPermissions');
  expect(options.allowDangerouslySkipPermissions).toBe(true);
  expect(options.mcpServers).toHaveProperty('albireo_computer');
  // 会話は Claude Code に残し（persistSession は既定）、作業場所は回によらず同じ
  expect(options.persistSession).toBeUndefined();
  expect(options.resume).toBeUndefined();
  expect(options.cwd).toBe(join(home.dir, 'agent-work'));
  const { value } = await prompt.next();
  expect(value.message.content[1].source).toMatchObject({ media_type: 'image/png', data: 'YQ==' });
  expect(vi.mocked(req.delta).mock.calls).toEqual([['こん'], ['にちは']]);
  expect(close).toHaveBeenCalledOnce();
});

it('作業中に足した頼みを priority next で流し込み、echo で渡ったと知らせ、中断の記録は別の text で前に置く', async () => {
  const delivered = vi.fn();
  const steers = createSteers(delivered);
  steers.push({ id: 's1', text: '青にして', via: 'text' });
  const req = { ...turn(), steers, note: '<albireo-interruption>\n止めました\n</albireo-interruption>\n\n' };
  const sent: { priority?: string; uuid?: string; message: { content: unknown } }[] = [];
  query.mockImplementationOnce(({ prompt }: { prompt: AsyncGenerator<typeof sent[number]> }) => {
    const messages = (async function* () {
      for (let i = 0; i < 2; i++) sent.push((await prompt.next()).value);
      yield { type: 'system', subtype: 'init' };
      yield { type: 'user', isReplay: true, uuid: sent[1].uuid, message: { content: '青にして' } };
      yield success;
    })();
    return Object.assign(messages, { close: vi.fn() });
  });
  await runClaude(req);
  expect((sent[0].message.content as { text: string }[])[0].text).toContain('<albireo-interruption>');
  expect(sent[1]).toMatchObject({ priority: 'next', message: { content: '青にして' } });
  expect(delivered).toHaveBeenCalledWith(expect.objectContaining({ id: 's1' }));
  expect(steers.sealed).toBe(true);
  expect(query.mock.calls.at(-1)![0].options.extraArgs).toEqual({ 'replay-user-messages': null });
});

it('使用率が高い期限まで同じ鍵を避け、認証の失敗は応答に混ぜない', async () => {
  const req = turn();
  const resetsAt = Math.floor(Date.now() / 1000) + 60;
  const close = session([
    { type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', utilization: 0.87, resetsAt } },
    { type: 'assistant', error: 'authentication_failed' },
  ]);
  await expect(runClaude(req)).rejects.toThrow('agent.error.key');
  expect(availability({ ...req.profile, id: 'other' }).usage).toBe(87);
  expect(availability(req.profile, resetsAt * 1000).usage).toBe(0);
  expect(req.delta).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});

it('Mac の Claude Code がキーチェーンのログインを読めるよう、USER と LOGNAME を渡す', async () => {
  vi.stubEnv('USER', 'albireo-test');
  vi.stubEnv('LOGNAME', 'albireo-test');
  vi.stubEnv('ANTHROPIC_API_KEY', 'not-passed');
  try {
    session([success]);
    await runClaude(turn());
    const { options } = query.mock.calls.at(-1)![0];
    expect(options.env).toMatchObject({ USER: 'albireo-test', LOGNAME: 'albireo-test' });
    expect(options.env.ANTHROPIC_API_KEY).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
  }
});

it('Claude Code 自身のログインの印（CLAUDE_CODE_OAUTH_TOKEN）は渡し、接続先の鍵（ANTHROPIC_API_KEY）は渡さない', async () => {
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'oauth-test');
  vi.stubEnv('ANTHROPIC_API_KEY', 'not-passed');
  try {
    session([success]);
    await runClaude(turn());
    const { options } = query.mock.calls.at(-1)![0];
    expect(options.env.CLAUDE_CODE_OAUTH_TOKEN).toBe('oauth-test');
    expect(options.env.ANTHROPIC_API_KEY).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
  }
});

it('前の回の会話の記録があれば resume で続け、まだ知らない発言とその絵だけを送る。別の会話になったら使わない', async () => {
  mkdirSync(join(home.dir, '.claude', 'projects', 'work'), { recursive: true });
  writeFileSync(join(home.dir, '.claude', 'projects', 'work', 'native-1.jsonl'), '');
  const req = { ...turn(), resume: { id: 'native-1', prompt: 'くちばしだけ赤くして', images: [] } };
  session([{ type: 'system', subtype: 'init', session_id: 'native-1' }, success]);
  await runClaude(req);
  const { options, prompt } = query.mock.calls.at(-1)![0];
  expect(options.resume).toBe('native-1');
  const { value } = await prompt.next();
  expect(value.message.content).toEqual([{ type: 'text', text: 'くちばしだけ赤くして' }]);
  expect(req.onSession).toHaveBeenCalledWith('native-1');

  const other = { ...turn(), resume: { id: 'native-1', prompt: '続けて', images: [] } };
  session([{ type: 'system', subtype: 'init', session_id: 'native-2' }, success]);
  await expect(runClaude(other)).rejects.toThrow('agent.error.net');
  expect(other.onSession).toHaveBeenCalledWith(null);
  expect(other.delta).not.toHaveBeenCalled();
});

it('続ける会話の記録が無ければ、新しく始めて引き継ぎの文と絵を送る', async () => {
  const req = { ...turn(), prompt: '引き継ぎの文', resume: { id: 'gone', prompt: '続けて', images: [] } };
  session([{ type: 'system', subtype: 'init', session_id: 'fresh' }, success]);
  await runClaude(req);
  const { options, prompt } = query.mock.calls.at(-1)![0];
  expect(options.resume).toBeUndefined();
  const { value } = await prompt.next();
  expect(value.message.content[0]).toEqual({ type: 'text', text: '引き継ぎの文' });
  expect(value.message.content[1].type).toBe('image');
  expect(req.onSession).toHaveBeenCalledWith('fresh');
});

it('Claude Code の道具の始まり（入力）と終わり（結果の文）を知らせ、Albireo の道具は数えない（runTool の側で数える）', async () => {
  const onTool = vi.fn();
  const onContext = vi.fn();
  const req = { ...turn(), onTool, onContext };
  session([
    { type: 'assistant', parent_tool_use_id: null, message: { usage: { input_tokens: 10, cache_read_input_tokens: 150_000, cache_creation_input_tokens: 5 }, content: [
      { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'dir' } },
      { type: 'tool_use', id: 't2', name: 'mcp__albireo_computer__screenshot', input: {} },
    ] } },
    { type: 'user', message: { content: [
      { type: 'tool_result', tool_use_id: 't1', content: 'ok' },
      { type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: 'shot' }, { type: 'image' }] },
    ] } },
    success,
  ]);
  await runClaude(req);
  expect(onTool.mock.calls).toEqual([['t1', 'Bash', 'start', { command: 'dir' }], ['t1', '', 'end', 'ok'], ['t2', '', 'end', 'shot']]);
  // 会話の大きさは入力・キャッシュの読み・書きの和（離れた後の圧縮を決める）
  expect(onContext).toHaveBeenCalledWith(150_015);
});

it('圧縮の回（/compact）は本文も道具も無く終わっても誤りにしない', async () => {
  session([{ type: 'result', subtype: 'success', is_error: false, result: '' }]);
  await expect(runClaude({ ...turn(), compact: true })).resolves.toBeUndefined();
  session([{ type: 'result', subtype: 'success', is_error: false, result: '' }]);
  await expect(runClaude(turn())).rejects.toThrow();
});

it('道具を使って本文なしで終えたのは成功（黙る方針）。道具も本文も無いのは接続先の失敗', async () => {
  const quiet = turn();
  session([
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'mcp__albireo_computer__open_application', input: {} }] } },
    { type: 'result', subtype: 'success', result: '' },
  ]);
  await expect(runClaude(quiet)).resolves.toBeUndefined();
  expect(quiet.delta).not.toHaveBeenCalled();
  session([{ type: 'result', subtype: 'success', result: '' }]);
  await expect(runClaude(turn())).rejects.toThrow('agent.error.net');
});
