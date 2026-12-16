import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentStreamEvent } from '@shared/agent';
import { DEFAULT_AGENT } from '@shared/agent';
import { clearTools, registerTool } from '../../../src/main/tools/registry';
import { registerAgent, sendTurn, subscribeStream } from '../../../src/main/agents';

const handlers = vi.hoisted(() => new Map<string, Function>());
const dir = mkdtempSync(join(tmpdir(), 'albireo-agent-'));
vi.mock('electron', () => ({ app: { getPath: () => dir } }));
vi.mock('../../../src/main/app-ipc', () => ({ setAppState: vi.fn() }));
vi.mock('../../../src/main/ipc/handle', () => ({
  handle: (channel: string, fn: Function) => handlers.set(channel, fn), broadcast: vi.fn(),
}));

registerAgent();
const events: AgentStreamEvent[] = [];
const unsubscribe = subscribeStream(event => events.push(event));
const file = join(dir, 'thread.jsonl');
writeFileSync(file, '{"role":"assistant","text":"前回"}\n{"role":');
beforeEach(() => {
  events.length = 0;
  handlers.get('agent:save')!([{ ...DEFAULT_AGENT, kind: 'openai-compatible' }]);
  vi.stubEnv('FIREWORKS_API_KEY', 'test-only');
});
afterEach(() => {
  handlers.get('agent:stop')!();
  clearTools();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(() => {
  unsubscribe();
  rmSync(dir, { recursive: true });
});

function stream(...deltas: unknown[]) {
  const lines = deltas.map(delta => 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\r\n\r\n');
  const bytes = new TextEncoder().encode(lines.join('') + 'data: [DONE]\n\n');
  return new Response(new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.slice(i, i + 3));
      controller.close();
    },
  }));
}

it('音声と文字は一つの履歴に追記し、分割された道具の引数と日本語を復元する', async () => {
  const run = vi.fn(async () => '12:00');
  registerTool({ name: 'test_time', description: '時刻', inputSchema: { type: 'object' }, run });
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(stream(
      { tool_calls: [{ index: 0, id: 'one', function: { name: 'test_time', arguments: '{"city":' } }] },
      { tool_calls: [{ index: 0, function: { arguments: '"東京"}' } }] },
    ))
    .mockResolvedValueOnce(stream({ content: '正' }, { content: '午です' }));
  vi.stubGlobal('fetch', fetchMock);
  const { turnId } = sendTurn({ text: '何時？', via: 'voice' });
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '正午です' }));
  expect(events.map(e => e.type)).toEqual(['start', 'tool', 'tool', 'delta', 'delta', 'end']);
  expect(run).toHaveBeenCalledWith({ city: '東京' }, expect.objectContaining({ turnId }));
  const body = JSON.parse(fetchMock.mock.calls[1][1].body);
  expect(body.messages.at(-1)).toEqual({ role: 'tool', content: '12:00', tool_call_id: 'one' });
  expect(body.model).toEqual(DEFAULT_AGENT.model);
  expect(handlers.get('agent:history')!().map((message: { text: string }) => message.text)).toEqual(['前回', '何時？', '正午です']);
  expect(readFileSync(file, 'utf8')).toContain('\n{"id":');
  expect(readFileSync(file, 'utf8')).not.toContain('test-only');
});

it('停止時は通信に中断を伝え、遅れて届いた応答を次の依頼に混ぜない', async () => {
  let resolveLate!: (response: Response) => void;
  const late = new Promise<Response>(resolve => { resolveLate = resolve; });
  const fetchMock = vi.fn().mockReturnValueOnce(late).mockResolvedValueOnce(stream({ content: '次' }));
  vi.stubGlobal('fetch', fetchMock);
  const first = sendTurn({ text: '止めて', via: 'text' });
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  handlers.get('agent:stop')!();
  expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
  const next = sendTurn({ text: '次', via: 'text' });
  resolveLate(stream({ content: '古い' }));
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId: next.turnId, text: '次' }));
  expect(events.filter(e => e.turnId === first.turnId).map(e => e.type)).toEqual(['start', 'end']);
});

it('鍵が無いときは通信せず辞書のキーを返す', async () => {
  vi.stubEnv('FIREWORKS_API_KEY', '');
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  sendTurn({ text: 'こんにちは', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'error', message: 'agent.error.noKey' }));
  expect(fetchMock).not.toHaveBeenCalled();
});
