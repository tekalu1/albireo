// 停止の後の回で、状態を変える道具の最初の呼び出しだけを保留にする（A）。
// Pleiad Agent の経路で、読むだけの道具・1 回目・2 回目・［続ける］・送り直しを確かめる。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentStreamEvent, ChatMessage } from '@shared/agent';
import { DEFAULT_AGENT } from '@shared/agent';
import { clearTools, registerTool } from '../../../src/main/tools/registry';

const handlers = vi.hoisted(() => new Map<string, Function>());
const guardState = vi.hoisted(() => ({
  afterStop: [] as (string | undefined)[],
  guard: undefined as { check(name: string): string | undefined } | undefined,
}));
vi.mock('../../../src/main/agents/claude-path', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/main/agents/claude-path')>(), findClaude: () => 'local/claude.exe',
}));
const dir = mkdtempSync(join(tmpdir(), 'albireo-resume-guard-'));
vi.mock('electron', () => ({ app: { getPath: () => dir, once: vi.fn() } }));
vi.mock('../../../src/main/app-ipc', () => ({ setAppState: vi.fn() }));
vi.mock('../../../src/main/computer', async () => {
  const { createStopResumeGuard } = await import('../../../src/main/computer/stop-resume-guard');
  return {
    beginComputerTurn: vi.fn(async (_turnId: string, _signal: AbortSignal, afterStop?: string) => {
      guardState.afterStop.push(afterStop);
      guardState.guard = afterStop ? createStopResumeGuard('ja', afterStop) : undefined;
    }),
    endComputerTurn: () => { guardState.guard = undefined; },
    checkStopResumeGuard: (name: string) => guardState.guard?.check(name),
    captureScreen: async () => undefined,
    computerGuide: () => '', computerToolDefs: () => [], computerShellEnv: () => null,
    SERVER_NAME: 'albireo_computer', toolActivity: () => ({}), setShellEndHandler: () => {},
  };
});
vi.mock('../../../src/main/ipc/handle', () => ({
  handle: (channel: string, fn: Function) => handlers.set(channel, fn), broadcast: vi.fn(),
}));
vi.mock('../../../src/main/workspace', () => ({
  workspacePrompt: async () => '', registerWorkspaceTools: vi.fn(), onWorkspaceMove: vi.fn(), resetDelivered: vi.fn(),
}));

const { readHistory } = await import('../../../src/main/agents/history');
const { registerAgent, sendTurn, subscribeStream } = await import('../../../src/main/agents');

registerAgent();
const events: AgentStreamEvent[] = [];
const unsubscribe = subscribeStream(event => events.push(event));
const file = join(dir, 'thread.jsonl');
writeFileSync(file, '');

function resetHistory(reason: 'user' | 'quit' | 'redirect' = 'user') {
  writeFileSync(file, '');
  const stopped: ChatMessage['stopped'] = { at: 2, reason, tools: [] };
  const record = readHistory();
  record.length = 0;
  record.push(
    { id: 'u-stop', role: 'user', text: '前の頼み', at: 1 },
    { id: 'a-stop', role: 'assistant', text: '途中まで', at: 2, stopped },
  );
}

beforeEach(() => {
  events.length = 0;
  guardState.afterStop.length = 0;
  guardState.guard = undefined;
  resetHistory();
  handlers.get('agent:save')!([{ ...DEFAULT_AGENT, kind: 'openai-compatible' }]);
  vi.stubEnv('FIREWORKS_API_KEY', 'test-only');
  vi.stubEnv('OPENROUTER_API_KEY', '');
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
  const lines = deltas.map(delta => 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n');
  lines.push('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\n');
  return new Response(lines.join('') + 'data: [DONE]\n\n');
}
const call = (name: string, id = 'c-' + name) => ({ tool_calls: [{ index: 0, id, function: { name: 'mcp__albireo_computer__' + name, arguments: '{}' } }] });
const history = () => handlers.get('agent:history')!() as ChatMessage[];

it('停止の後は読むだけの道具を通し、状態を変える最初の呼び出しだけ失敗として保留し、2 回目は実行する', async () => {
  const readRun = vi.fn(async () => '画面の状態');
  const writeRun = vi.fn(async () => '操作しました');
  registerTool({ name: 'screenshot', description: '画面を見る', inputSchema: { type: 'object' }, run: readRun });
  registerTool({ name: 'test_mutating', description: '状態を変える', inputSchema: { type: 'object' }, run: writeRun });
  const mock = vi.fn()
    .mockResolvedValueOnce(stream(call('screenshot')))
    .mockResolvedValueOnce(stream(call('test_mutating', 'c-mutating-1')))
    .mockResolvedValueOnce(stream(call('test_mutating', 'c-mutating-2')))
    .mockResolvedValueOnce(stream({ content: '済みました' }));
  vi.stubGlobal('fetch', mock);

  const { turnId } = sendTurn({ text: '今は何が見えてる？', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '済みました' }));

  expect(guardState.afterStop[0]).toBe('今は何が見えてる？');
  expect(readRun).toHaveBeenCalledOnce();
  expect(writeRun).toHaveBeenCalledOnce();
  const calls = history().at(-1)?.toolCalls ?? [];
  expect(calls.map(c => c.name)).toEqual(['screenshot', 'test_mutating', 'test_mutating']);
  expect(calls[0].result).toEqual({ text: '画面の状態' });
  expect(calls[1].result?.isError).toBe(true);
  expect(calls[1].result?.text).toContain('この道具（test_mutating）はまだ実行していません');
  expect(calls[1].result?.text).toContain('今は何が見えてる？');
  expect(calls[2].result).toEqual({ text: '操作しました' });
  const afterHeld = JSON.parse(mock.mock.calls[2][1].body);
  const heldResult = afterHeld.messages.find((m: { role?: string; tool_call_id?: string }) => m.role === 'tool' && m.tool_call_id === 'c-mutating-1');
  expect(JSON.parse(heldResult.content).data.response.isError).toBe(true);
});

it('［続ける］では停止後の保留を付けない', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(stream({ content: '続きです' })));
  const resumed = handlers.get('agent:resume')!() as { turnId: string };
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId: resumed.turnId, text: '続きです' }));
  expect(guardState.afterStop[0]).toBeUndefined();
});

it('作業中の言い直しで送り直した回では停止後の保留を付けない', async () => {
  let release!: () => void;
  const started = new Promise<void>(resolve => {
    registerTool({
      name: 'screenshot', description: '画面を見る', inputSchema: { type: 'object' },
      run: (_input, ctx) => new Promise<string>((done, fail) => {
        resolve();
        release = () => done('見えました');
        ctx.signal.addEventListener('abort', () => fail(ctx.signal.reason), { once: true });
      }),
    });
  });
  const mock = vi.fn()
    .mockResolvedValueOnce(stream(call('screenshot')))
    .mockResolvedValueOnce(stream({ content: '言い直しで進めます' }));
  vi.stubGlobal('fetch', mock);
  const { turnId } = sendTurn({ text: '最初の頼み', via: 'text' });
  await started;
  sendTurn({ text: 'やっぱりこうして', via: 'text' });
  release();
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '言い直しで進めます' }));
  expect(guardState.afterStop[0]).toBe('最初の頼み');
  expect(guardState.afterStop[1]).toBeUndefined();
});
