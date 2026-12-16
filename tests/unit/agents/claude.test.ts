import { expect, it, vi } from 'vitest';
import { DEFAULT_AGENT } from '@shared/agent';
import { runClaude } from '../../../src/main/agents/claude';
import { availability } from '../../../src/main/agents/connections';
import type { Turn } from '../../../src/main/agents/turn';

const query = vi.hoisted(() => vi.fn());
vi.mock('@anthropic-ai/claude-agent-sdk', async importOriginal => ({
  ...await importOriginal<typeof import('@anthropic-ai/claude-agent-sdk')>(), query,
}));
vi.mock('electron', () => ({ app: {} }));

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

function session(events: unknown[]) {
  const close = vi.fn();
  query.mockReturnValueOnce({ close, async *[Symbol.asyncIterator]() { yield* events; } });
  return close;
}

it('Agent SDK には選んだ接続先と登録した道具だけを渡し、画像と本文を送り、最終文を二重に流さない', async () => {
  const req = turn();
  const close = session([
    ...['こん', 'にちは'].map(text => ({ type: 'stream_event', event: {
      type: 'content_block_delta', delta: { type: 'text_delta', text },
    } })),
    { type: 'result', subtype: 'success', result: 'こんにちは' },
  ]);
  await runClaude(req);
  const { options, prompt } = query.mock.calls.at(-1)![0];
  expect(options.env.ANTHROPIC_BASE_URL).toBe('https://api.fireworks.ai/inference');
  expect(options.env.OPENROUTER_API_KEY).toBeUndefined();
  expect(options.tools).toEqual([]);
  expect(options.allowedTools).toEqual(['mcp__albireo__content_open']);
  expect(options.persistSession).toBe(false);
  const { value } = await prompt.next();
  expect(value.message.content[1].source).toMatchObject({ media_type: 'image/png', data: 'YQ==' });
  expect(vi.mocked(req.delta).mock.calls).toEqual([['こん'], ['にちは']]);
  expect(close).toHaveBeenCalledOnce();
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
