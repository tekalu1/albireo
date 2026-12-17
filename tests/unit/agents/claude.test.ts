import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT } from '@shared/agent';
import { discardVoice, prepareVoice, runClaude } from '../../../src/main/agents/claude';
import { availability } from '../../../src/main/agents/connections';
import type { Turn } from '../../../src/main/agents/turn';
import { createSteers } from '../../../src/main/agents/steer';

const { query, startup } = vi.hoisted(() => ({ query: vi.fn(), startup: vi.fn() }));
vi.mock('../../../src/main/agents/claude-path', () => ({ findClaude: () => 'local/claude.exe' }));
vi.mock('../../../src/main/agents/claude-spawn.ts?modulePath', () => ({ default: 'test' }));
vi.mock('@anthropic-ai/claude-agent-sdk', async importOriginal => ({
  ...await importOriginal<typeof import('@anthropic-ai/claude-agent-sdk')>(), query, startup,
}));
vi.mock('electron', () => ({ app: {} }));
vi.mock('../../../src/main/computer', () => ({ computerShellEnv: () => null, SERVER_NAME: 'albireo_computer' }));

function turn(): Turn {
  return {
    profile: DEFAULT_AGENT, key: 'test-only', system: 'テスト', signal: new AbortController().signal,
    images: ['data:image/png;base64,YQ=='],
    history: [{ id: '1', role: 'user', text: '説明', at: 1 }],
    tools: [{ name: 'content_open', description: '開く', inputSchema: {
      type: 'object', properties: { name: { type: 'string' } }, required: ['name'],
    }, run: vi.fn() }],
    delta: vi.fn(), runTool: vi.fn(),
  };
}

afterEach(() => {
  discardVoice();
  vi.clearAllMocks();
  vi.useRealTimers();
});

function session(events: unknown[], start = query) {
  const close = vi.fn();
  const messages = (async function* () { yield* events; })();
  start.mockReturnValueOnce(Object.assign(messages, { close }));
  return close;
}

const success = { type: 'result', subtype: 'success', result: 'Hello!' };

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

it.each(['voice', 'text'] as const)('先行起動したプロセスで %s の履歴を一度だけ送り、終了処理を待たない', async via => {
  const warm = { query: vi.fn(), close: vi.fn() };
  startup.mockResolvedValueOnce(warm);
  await Promise.all([prepareVoice(turn()), prepareVoice(turn())]);
  expect(startup).toHaveBeenCalledOnce();
  expect(startup.mock.calls[0][0].options.pathToClaudeCodeExecutable).toBe('local/claude.exe');
  expect(startup.mock.calls[0][0].prompt).toBeUndefined();
  expect(warm.query).not.toHaveBeenCalled();
  const req = turn();
  req.history.push({ id: '2', role: 'user', text: 'Hello!', via, at: 2 });
  const close = vi.fn();
  const cleanup = vi.fn();
  const messages = (async function* () { yield success; })();
  warm.query.mockReturnValueOnce(Object.assign(messages, { close, return: cleanup }));
  await runClaude(req);
  const { value } = await warm.query.mock.calls[0][0].next();
  expect(value.message.content[0].text.startsWith('[Voice]')).toBe(via === 'voice');
  expect(value.message.content[0].text).toMatch(/説明[\s\S]*Latest user message:\nHello!$/);
  expect(req.delta).toHaveBeenCalledWith('Hello!');
  expect(query).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
  expect(cleanup).not.toHaveBeenCalled();
  session([success]);
  await runClaude(turn());
  expect(query).toHaveBeenCalledOnce();
  expect(warm.query).toHaveBeenCalledOnce();
});

it('準備後に鍵や道具が変わったら流用しない。使われなかったプロセスは時間では閉じず、破棄したときに閉じる', async () => {
  vi.useFakeTimers();
  const warm = { query: vi.fn(), close: vi.fn() };
  startup.mockResolvedValueOnce(warm);
  await prepareVoice(turn());
  for (const change of [{ key: 'other' }, { tools: [] }]) {
    session([success]);
    await runClaude({ ...turn(), ...change });
  }
  expect(warm.query).not.toHaveBeenCalled();
  expect(query).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(60 * 60_000);
  expect(warm.close).not.toHaveBeenCalled();
  discardVoice();
  expect(warm.close).toHaveBeenCalledOnce();
});

it('先行起動中に発話が確定しても同じプロセスで送信する', async () => {
  const warm = { query: vi.fn(), close: vi.fn() };
  session([success], warm.query);
  startup.mockResolvedValueOnce(warm);
  await Promise.all([prepareVoice(turn()), runClaude(turn())]);
  expect(query).not.toHaveBeenCalled();
  expect(warm.query).toHaveBeenCalledOnce();
});

it('先行起動に失敗しても通常の手順で送信できる', async () => {
  startup.mockRejectedValueOnce(new Error());
  await prepareVoice(turn());
  session([success]);
  await runClaude(turn());
  expect(query).toHaveBeenCalledOnce();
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
  expect(options.env.ANTHROPIC_BASE_URL).toBe('https://api.fireworks.ai/inference');
  expect(options.env.OPENROUTER_API_KEY).toBeUndefined();
  expect(options.tools).toEqual({ type: 'preset', preset: 'claude_code' });
  expect(options.allowedTools).toBeUndefined();
  expect(options.permissionMode).toBe('bypassPermissions');
  expect(options.allowDangerouslySkipPermissions).toBe(true);
  expect(options.mcpServers).toHaveProperty('albireo_computer');
  expect(options.persistSession).toBe(false);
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
