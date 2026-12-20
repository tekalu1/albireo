// API の鍵で動く AI を Pleiad Agent で動かす（pleiad.ts）：鍵の渡し方・道具の渡し方・画像の合計の上限
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentStreamEvent } from '@shared/agent';
import { DEFAULT_AGENT } from '@shared/agent';
import { clearTools, registerTool } from '../../../src/main/tools/registry';
import { registerAgent, sendTurn, subscribeStream } from '../../../src/main/agents';
import { boundImages } from '../../../src/main/agents/pleiad';

const captureScreen = vi.hoisted(() => vi.fn());
const handlers = vi.hoisted(() => new Map<string, Function>());
vi.mock('../../../src/main/agents/claude-path', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/main/agents/claude-path')>(), findClaude: () => 'local/claude.exe',
}));
const dir = mkdtempSync(join(tmpdir(), 'albireo-pleiad-'));
vi.mock('electron', () => ({ app: { getPath: () => dir, once: vi.fn() } }));
vi.mock('../../../src/main/app-ipc', () => ({ setAppState: vi.fn() }));
vi.mock('../../../src/main/computer', () => ({
  captureScreen, beginComputerTurn: async () => {}, endComputerTurn: () => {}, computerGuide: () => '', computerToolDefs: () => [],
  computerShellEnv: () => null, SERVER_NAME: 'albireo_computer', toolActivity: () => ({}), setShellEndHandler: () => {},
  checkStopResumeGuard: () => undefined,
}));
vi.mock('../../../src/main/ipc/handle', () => ({
  handle: (channel: string, fn: Function) => handlers.set(channel, fn), broadcast: vi.fn(),
}));

registerAgent();
const events: AgentStreamEvent[] = [];
const unsubscribe = subscribeStream(event => events.push(event));
beforeEach(() => {
  events.length = 0;
  handlers.get('agent:save')!([{ ...DEFAULT_AGENT, kind: 'openai-compatible' }]);
  vi.stubEnv('FIREWORKS_API_KEY', 'test-only-key');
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
const png = (bytes: number) => Buffer.alloc(bytes).toString('base64');

it('鍵は要求の Authorization にだけ付け、環境変数には置かない。Pleiad Agent の道具を切らずに Albireo の道具を足す', async () => {
  const keyEnv = Object.keys(process.env).length;
  registerTool({ name: 'test_shot', description: '画面', inputSchema: { type: 'object' },
    run: async () => ({ parts: [{ type: 'image', mime: 'image/png', base64: png(4) }, { type: 'text', text: '撮りました' }] }) });
  const mock = vi.fn()
    .mockResolvedValueOnce(stream({ tool_calls: [{ index: 0, id: 'shot', function: { name: 'mcp__albireo_computer__test_shot', arguments: '{}' } }] }))
    .mockResolvedValueOnce(stream({ content: '見ました' }));
  vi.stubGlobal('fetch', mock);
  const { turnId } = sendTurn({ text: '画面を見て', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '見ました' }));
  const [url, init] = mock.mock.calls[0];
  expect(url).toBe(DEFAULT_AGENT.baseUrl + '/chat/completions');
  expect(init.headers.Authorization).toBe('Bearer test-only-key');
  expect(Object.keys(process.env)).toHaveLength(keyEnv);
  expect(Object.values(process.env)).not.toContain('Bearer test-only-key');
  const first = JSON.parse(init.body);
  expect(first.reasoning_effort).toBe('none');
  const names = first.tools.map((t: { function: { name: string } }) => t.function.name);
  expect(names).toEqual(expect.arrayContaining(['run_shell', 'read_file', 'write_file', 'mcp__albireo_computer__test_shot']));
  // 道具の画像は、道具の結果の後の人の発言として渡る（Chat Completions の tool は文字だけ）
  const second = JSON.parse(mock.mock.calls[1][1].body).messages;
  expect(second.at(-1)).toMatchObject({ role: 'user', content: [{ type: 'text' }, { type: 'image_url' }] });
  expect(second.at(-2).content).toContain('撮りました');
});

it('既定の Fireworks 以外の接続先には reasoning_effort を送らない', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'test-only');
  handlers.get('agent:save')!([{ ...DEFAULT_AGENT, kind: 'openai-compatible', secretRef: 'OPENAI_API_KEY', baseUrl: 'https://api.openai.com/v1', model: 'gpt-test' }]);
  const mock = vi.fn().mockResolvedValueOnce(stream({ content: 'OK' }));
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: '確認', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: 'OK' }));
  const body = JSON.parse(mock.mock.calls[0][1].body);
  expect(body.model).toBe('gpt-test');
  expect(body).not.toHaveProperty('reasoning_effort');
});

it('画面が変わらなくても、run や screenshot の後も最新の画面を 1 枚送る', async () => {
  const shot = vi.fn().mockResolvedValueOnce(png(1)).mockResolvedValue(png(2));
  registerTool({ name: 'screenshot', description: '画面', inputSchema: { type: 'object' },
    run: async () => ({ parts: [{ type: 'image', mime: 'image/png', base64: png(3) }] }) });
  captureScreen.mockImplementation(async () => ({ parts: [{ type: 'image', mime: 'image/png', base64: await shot() }] }));
  const mock = vi.fn();
  for (const name of ['computer_batch', 'wait', 'run']) {
    registerTool({ name, description: name, inputSchema: { type: 'object' }, run: async () => 'ok' });
  }
  for (const [index, name] of ['computer_batch', 'wait', 'run', 'screenshot', 'run'].entries()) {
    mock.mockResolvedValueOnce(stream({ tool_calls: [{ index: 0, id: name + index,
      function: { name: 'mcp__albireo_computer__' + name, arguments: '{}' } }] }));
  }
  mock.mockResolvedValueOnce(stream({ content: '完了' }));
  vi.stubGlobal('fetch', mock);
  const { turnId } = sendTurn({ text: '操作して', via: 'voice' });
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '完了' }));
  const requests = mock.mock.calls.map(([, init]) => JSON.parse(init.body).messages);
  expect(shot).toHaveBeenCalledTimes(3);
  expect(requests.map(messages => JSON.stringify(messages).match(/"type":"image_url"/g)?.length ?? 0))
    .toEqual([1, 1, 1, 1, 1, 1]);
  for (const [i, bytes] of [1, 2, 2, 2, 3, 3].entries()) {
    expect(JSON.stringify(requests[i])).toContain('data:image/png;base64,' + png(bytes));
  }
  expect(JSON.stringify(requests[2])).toContain('Screen unchanged');
  expect(JSON.stringify(requests[3])).not.toContain('Screen unchanged');
});

it('最初は頼みに添えた画像だけを送り、操作の後に初めて画面を撮って送る', async () => {
  const attachment = 'data:image/png;base64,' + png(5);
  captureScreen.mockReset().mockResolvedValue({ parts: [{ type: 'image', mime: 'image/png', base64: png(6) }] });
  for (const name of ['screenshot', 'left_click']) {
    registerTool({ name, description: name, inputSchema: { type: 'object' }, run: async () => 'ok' });
  }
  const mock = vi.fn()
    .mockResolvedValueOnce(stream({ tool_calls: [{ index: 0, id: 'click',
      function: { name: 'mcp__albireo_computer__left_click', arguments: '{}' } }] }))
    .mockResolvedValueOnce(stream({ content: '完了' }));
  vi.stubGlobal('fetch', mock);
  const { turnId } = sendTurn({ text: 'この絵を見て操作して', via: 'text', attachments: [attachment] });
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '完了' }));
  expect(captureScreen).toHaveBeenCalledTimes(1);
  expect(mock.mock.invocationCallOrder[0]).toBeLessThan(captureScreen.mock.invocationCallOrder[0]);
  const images = mock.mock.calls.map(([, init]) => JSON.parse(init.body).messages
    .flatMap((m: { content: unknown }) => m.content)
    .filter((part: { type: string }) => part?.type === 'image_url')
    .map((part: { image_url: { url: string } }) => part.image_url.url));
  expect(images).toEqual([[attachment], ['data:image/png;base64,' + png(6)]]);
});

it('手で添えた画像も本文の後に置く', () => {
  const image = { kind: 'image', mime: 'image/png', dataBase64: png(4) };
  const prompt = { kind: 'text', text: '見て' };
  const messages = [{ role: 'user', content: [image] }, { role: 'user', content: [prompt] }];
  expect(boundImages(messages)).toEqual([{ role: 'user', content: [prompt, image] }]);
  expect(messages).toHaveLength(2);
});

it('小さい画像でも最新の 1 枚を残し、古い画面の写しは文に替える（元の会話は書き換えない）', () => {
  const data = png(4);
  const shot = (id: string) => ({ role: 'tool', content: [{ kind: 'tool_result', toolCallId: id, result: { kind: 'mcp',
    data: { tool: 't', response: { content: [{ type: 'image', mimeType: 'image/png', data: data }, { type: 'text', text: id }] } } } }] });
  const messages = [
    { role: 'user', content: [{ kind: 'text', text: '見て' }, { kind: 'image', mime: 'image/png', dataBase64: data }] },
    shot('a'), shot('b'),
  ];
  const out = boundImages(messages);
  const items = (m: typeof out[number]) => m.content[0].result!.data!.response!.content as { type: string }[];
  // 最新の 1 枚だけが残る
  expect(items(out[2]).map(i => i.type)).toEqual(['image', 'text']);
  expect(items(out[1]).map(i => i.type)).toEqual(['text', 'text']);
  expect(out[0].content[1]).toEqual({ kind: 'text', text: expect.stringContaining('omitted') });
  expect(items(messages[1] as typeof out[number])[0].type).toBe('image');
  // 上限に収まるなら、そのまま渡す
  expect(boundImages(messages.slice(2))).toEqual(messages.slice(2));
});
