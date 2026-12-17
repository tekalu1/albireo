// 作業中に足した頼み（次の区切りで渡す）・中断の記録・［続ける］（承認済み 2026-12-17。Pleiad の途中送信・中断の記録・再開の写し）
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentSteerEvent, AgentStreamEvent } from '@shared/agent';
import { DEFAULT_AGENT } from '@shared/agent';
import { clearTools, registerTool } from '../../../src/main/tools/registry';
import { registerAgent, sendTurn, subscribeStream } from '../../../src/main/agents';
import { broadcast } from '../../../src/main/ipc/handle';

const handlers = vi.hoisted(() => new Map<string, Function>());
const shellEnd = vi.hoisted(() => ({ fn: undefined as ((prompt: string) => void) | undefined }));
vi.mock('../../../src/main/agents/claude-path', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/main/agents/claude-path')>(), findClaude: () => 'local/claude.exe',
}));
const dir = mkdtempSync(join(tmpdir(), 'albireo-stop-'));
vi.mock('electron', () => ({ app: { getPath: () => dir, once: vi.fn() } }));
vi.mock('../../../src/main/app-ipc', () => ({ setAppState: vi.fn() }));
vi.mock('../../../src/main/computer', () => ({
  beginComputerTurn: async () => {}, endComputerTurn: () => {}, computerGuide: () => '', computerToolDefs: () => [],
  computerShellEnv: () => null, SERVER_NAME: 'albireo_computer', toolActivity: () => ({}),
  setShellEndHandler: (fn: (prompt: string) => void) => { shellEnd.fn = fn; },
}));
vi.mock('../../../src/main/ipc/handle', () => ({
  handle: (channel: string, fn: Function) => handlers.set(channel, fn), broadcast: vi.fn(),
}));

registerAgent();
const events: AgentStreamEvent[] = [];
const unsubscribe = subscribeStream(event => events.push(event));
beforeEach(() => {
  events.length = 0;
  vi.mocked(broadcast).mockClear();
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
// Pleiad Agent（pleiad.ts）は Albireo の道具を MCP の道具として渡す（mcp__albireo_computer__<名前>）
const call = (name: string, args = '{}') => ({ tool_calls: [{ index: 0, id: 'c-' + name, function: { name: 'mcp__albireo_computer__' + name, arguments: args } }] });
const steerEvents = () => vi.mocked(broadcast).mock.calls.filter(([channel]) => channel === 'agent:steer').map(([, e]) => e as AgentSteerEvent);
const history = () => handlers.get('agent:history')!() as { role: string; text: string; stopped?: unknown }[];
const body = (mock: ReturnType<typeof vi.fn>, i: number) => JSON.parse(mock.mock.calls[i][1].body);

/** 走らせると、release() されるまで待つ道具（止められたら中断に従う） */
function slowTool(name = 'test_slow') {
  let release!: () => void;
  const started = new Promise<void>(resolve => {
    registerTool({
      name, description: name, inputSchema: { type: 'object' },
      run: (_input, ctx) => new Promise<string>((done, fail) => {
        resolve();
        release = () => done('済みました');
        ctx.signal.addEventListener('abort', () => fail(ctx.signal.reason), { once: true });
      }),
    });
  });
  return { started, release: () => release() };
}

it('作業中に送った頼みは止めずに足し、道具の結果の後の区切りで人の発言として渡す', async () => {
  const tool = slowTool();
  const mock = vi.fn()
    .mockResolvedValueOnce(stream(call('test_slow', '{"target":"会議室"}')))
    .mockResolvedValueOnce(stream({ content: '水曜で探し直します' }));
  vi.stubGlobal('fetch', mock);
  const { turnId } = sendTurn({ text: '火曜で会議室をとって', via: 'text' });
  await tool.started;
  const res = sendTurn({ text: 'やっぱり水曜にして', via: 'text' });
  // 同じ回に足す（新しい回を始めない・止めない）
  expect(res.turnId).toBe(turnId);
  expect(res.steer).toBeTruthy();
  expect(steerEvents()).toEqual([{ id: res.steer, state: 'pending' }]);
  tool.release();
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '水曜で探し直します' }));
  expect(events.filter(e => e.type === 'start')).toHaveLength(1);
  // 道具の結果の後に、足した頼みが人の発言として入る
  const second = body(mock, 1);
  expect(second.messages.at(-2)).toMatchObject({ role: 'tool', tool_call_id: 'c-test_slow' });
  expect(second.messages.at(-2).content).toContain('済みました');
  expect(second.messages.at(-1)).toEqual({ role: 'user', content: 'やっぱり水曜にして' });
  expect(steerEvents()).toEqual([{ id: res.steer, state: 'pending' }, { id: res.steer, state: 'delivered' }]);
  expect(history().slice(-3).map(m => m.text)).toEqual(['火曜で会議室をとって', 'やっぱり水曜にして', '水曜で探し直します']);
});

it('前の言い方が渡った後の声の言い足しは、渡ったときに記録のその行を置き換え、1 つの頼みとして残す（B）', async () => {
  const first = slowTool('test_first');
  const second = slowTool('test_second');
  const mock = vi.fn()
    .mockResolvedValueOnce(stream(call('test_first')))
    .mockResolvedValueOnce(stream(call('test_second')))
    .mockResolvedValueOnce(stream({ content: '閉じました' }));
  vi.stubGlobal('fetch', mock);
  const { turnId } = sendTurn({ text: 'ペイントで絵を描いて', via: 'text' });
  await first.started;
  const one = sendTurn({ text: '一旦やっぱ読み上げようか。', via: 'voice' });
  first.release();
  await second.started;
  // 前の言い方はもう渡った。言い足しは新しい頼みとして足し、まだ渡らないうちの言い足しはその本文を替える
  expect(history().at(-1)!.text).toBe('一旦やっぱ読み上げようか。');
  const two = sendTurn({ text: '一旦やっぱ読み上げようか。…やめよう。', via: 'voice', replaceLast: true });
  const three = sendTurn({ text: '一旦やっぱ読み上げようか。…やめよう。あのペイント閉じて。', via: 'voice', replaceLast: true });
  expect(two.turnId).toBe(turnId);
  expect(three.steer).toBe(two.steer);
  second.release();
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '閉じました' }));
  expect(body(mock, 2).messages.at(-1)).toEqual({ role: 'user', content: '一旦やっぱ読み上げようか。…やめよう。あのペイント閉じて。' });
  // 記録には 1 つの頼みとして残る（前の言い方の行を、最後の言い足しで置き換える）
  expect(history().slice(-3).map(m => m.text)).toEqual(['ペイントで絵を描いて', '一旦やっぱ読み上げようか。…やめよう。あのペイント閉じて。', '閉じました']);
  expect(steerEvents().filter(e => e.id === one.steer).map(e => e.state)).toEqual(['pending', 'delivered']);
});

it('Pleiad Agent に預けてまだ折り込まれていない言い方は、言い足しで書き替え、AI にも記録にも 1 つの頼みとして渡す（B）', async () => {
  const tool = slowTool();
  const mock = vi.fn()
    .mockResolvedValueOnce(stream(call('test_slow')))
    .mockResolvedValueOnce(stream({ content: '済み' }));
  vi.stubGlobal('fetch', mock);
  const { turnId } = sendTurn({ text: '描いて', via: 'text' });
  await tool.started;
  const one = sendTurn({ text: '閉じ', via: 'voice' });
  // Pleiad Agent の steer に預けた（次の区切りまで折り込まれない）。預けた本文を書き替える
  await new Promise(resolve => setTimeout(resolve, 0));
  const two = sendTurn({ text: '閉じて', via: 'voice', replaceLast: true });
  expect(two.steer).toBe(one.steer);
  tool.release();
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '済み' }));
  const users = body(mock, 1).messages.filter((m: { role: string }) => m.role === 'user').map((m: { content: string }) => m.content);
  expect(users.slice(-1)).toEqual(['閉じて']);
  expect(users).not.toContain('閉じ');
  expect(history().slice(-3).map(m => m.text)).toEqual(['描いて', '閉じて', '済み']);
  expect(steerEvents().filter(e => e.id === one.steer).map(e => e.state)).toEqual(['pending', 'delivered']);
});

it('裏のシェルのジョブの終わりの知らせは、走っている回へ途中送信で渡し（画面には出さない）、空いていれば新しい回で渡す', async () => {
  const tool = slowTool();
  const mock = vi.fn()
    .mockResolvedValueOnce(stream(call('test_slow')))
    .mockResolvedValueOnce(stream({ content: 'ビルドが終わりました。' }))
    .mockResolvedValueOnce(stream({ content: 'テストも終わりました。' }));
  vi.stubGlobal('fetch', mock);
  const { turnId } = sendTurn({ text: 'ビルドして', via: 'text' });
  await tool.started;
  shellEnd.fn!('ジョブ sh-1 が終わりました（終了コード 0）');
  tool.release();
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: 'ビルドが終わりました。' }));
  expect(body(mock, 1).messages.at(-1)).toEqual({ role: 'user', content: 'ジョブ sh-1 が終わりました（終了コード 0）' });
  expect(steerEvents()).toEqual([]);
  // 空いているときは新しい回で渡す
  shellEnd.fn!('ジョブ sh-2 が終わりました（終了コード 0）');
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: 'テストも終わりました。' }));
  expect(events.filter(e => e.type === 'start')).toHaveLength(2);
  expect(body(mock, 2).messages.at(-1)).toEqual({ role: 'user', content: 'ジョブ sh-2 が終わりました（終了コード 0）' });
});

it('返事を書き終えるまでに足した頼みも、同じ回の中で続けて答える', async () => {
  const mock = vi.fn();
  vi.stubGlobal('fetch', mock);
  let steer: string | undefined;
  mock.mockImplementationOnce(async () => {
    // 最初の返事を書いている間に頼みが足された
    steer = sendTurn({ text: 'あと、15 時も', via: 'voice' }).steer;
    return stream({ content: '10 時をとりました。' });
  }).mockResolvedValueOnce(stream({ content: '15 時もとりました。' }));
  const { turnId } = sendTurn({ text: '10 時をとって', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', turnId }));
  expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '10 時をとりました。15 時もとりました。' });
  expect(body(mock, 1).messages.slice(-2)).toEqual([
    { role: 'assistant', content: '10 時をとりました。' }, { role: 'user', content: 'あと、15 時も' },
  ]);
  expect(steerEvents().map(e => e.state)).toEqual(['pending', 'delivered']);
  expect(steer).toBeTruthy();
});

it('止めたら途中までを記録し、次の回の始めに中断の記録を人の発言とは別に添える', async () => {
  const tool = slowTool('computer_click');
  const mock = vi.fn()
    .mockResolvedValueOnce(stream({ content: '予約のページを開きます。' }, call('computer_click', '{"window":3,"target":"予約する"}')))
    .mockResolvedValueOnce(stream({ content: 'はい、別の会議室にします。' }));
  vi.stubGlobal('fetch', mock);
  const { turnId } = sendTurn({ text: '会議室をとって', via: 'text' });
  await tool.started;
  handlers.get('agent:stop')!();
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '予約のページを開きます。', stopped: true }));
  const stopped = history().at(-1)!;
  expect(stopped).toMatchObject({ role: 'assistant', text: '予約のページを開きます。',
    stopped: { reason: 'user', tools: [{ tool: 'computer_click', target: '予約する' }] } });
  const next = sendTurn({ text: '別の会議室にして', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', turnId: next.turnId }));
  const messages = body(mock, 1).messages;
  expect(messages.at(-1)).toEqual({ role: 'user', content: '別の会議室にして' });
  expect(messages.at(-2).role).toBe('user');
  expect(messages.at(-2).content).toContain('<albireo-interruption>');
  expect(messages.at(-2).content).toContain('- computer_click: 予約する');
  expect(messages.at(-2).content).toContain('これは利用者の発言ではなく');
  // 同じ会話を続けるので、止めた回の途中までの作業（道具の呼び出し）も次の回の AI に見える
  expect(JSON.stringify(messages)).toContain('mcp__albireo_computer__computer_click');
  // 記録は一度だけ伝える（続ける会話に残った 1 回だけ）
  mock.mockResolvedValueOnce(stream({ content: 'はい' }));
  const again = sendTurn({ text: 'ありがとう', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', turnId: again.turnId }));
  expect(JSON.stringify(body(mock, 2).messages).match(/<albireo-interruption>/g)).toHaveLength(1);
});

it('［続ける］は「続けてください」で続け、止めた回が無ければ何もしない', async () => {
  const tool = slowTool();
  const mock = vi.fn()
    .mockResolvedValueOnce(stream(call('test_slow')))
    .mockResolvedValueOnce(stream({ content: '続きをします' }));
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: '作業して', via: 'text' });
  await tool.started;
  handlers.get('agent:stop')!();
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', stopped: true }));
  const res = handlers.get('agent:resume')!();
  expect(res?.turnId).toBeTruthy();
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId: res.turnId, text: '続きをします' }));
  const messages = body(mock, 1).messages;
  expect(messages.at(-1)).toEqual({ role: 'user', content: '続けてください' });
  expect(messages.at(-2).content).toContain('- test_slow: -');
  expect(handlers.get('agent:resume')!()).toBeNull();
});

it('止めたときに渡っていなかった頼みは保留にし、［続ける］で先に渡す', async () => {
  const tool = slowTool();
  const mock = vi.fn()
    .mockResolvedValueOnce(stream(call('test_slow')))
    .mockResolvedValueOnce(stream({ content: '水曜でとります' }));
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: '火曜にとって', via: 'text' });
  await tool.started;
  const { steer } = sendTurn({ text: 'やっぱり水曜', via: 'text' });
  handlers.get('agent:stop')!();
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', stopped: true }));
  expect(steerEvents()).toEqual([{ id: steer, state: 'pending' }, { id: steer, state: 'held' }]);
  const res = handlers.get('agent:resume')!();
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId: res.turnId, text: '水曜でとります' }));
  expect(body(mock, 1).messages.at(-1)).toEqual({ role: 'user', content: 'やっぱり水曜' });
  expect(steerEvents().at(-1)).toEqual({ id: steer, state: 'delivered' });
});

// 承認済みモック 05-annotation の 05-3：頼みに付けた絵は、その作業が終わるまで AI に渡し続ける（記録にも残す）
it('頼みに付けた絵は、止めて［続ける］の回にも渡し、作業が終わった後の新しい頼みには渡さない', async () => {
  const pic = 'data:image/png;base64,QUJD';
  const tool = slowTool();
  const mock = vi.fn()
    .mockResolvedValueOnce(stream(call('test_slow')))
    .mockResolvedValueOnce(stream({ content: '印の部屋をとりました' }))
    .mockResolvedValueOnce(stream({ content: 'どういたしまして' }));
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: '赤で囲んだ部屋をとって', via: 'text', attachments: [pic] });
  await tool.started;
  expect(history().at(-1)).toMatchObject({ role: 'user', text: '赤で囲んだ部屋をとって', attachments: [pic] });
  handlers.get('agent:stop')!();
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', stopped: true }));
  const res = handlers.get('agent:resume')!();
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId: res.turnId, text: '印の部屋をとりました' }));
  // 続ける会話に最初の頼みの絵が残っている（送り直さない）
  const count = (i: number) => JSON.stringify(body(mock, i).messages).split(pic).length - 1;
  expect(count(1)).toBe(1);
  const next = sendTurn({ text: 'ありがとう', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', turnId: next.turnId }));
  expect(count(2)).toBe(1);
});

it('相づちだけの発話は、作業を止めず足しもしない', async () => {
  const tool = slowTool();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(stream(call('test_slow'))).mockResolvedValueOnce(stream({ content: '済み' })));
  const { turnId } = sendTurn({ text: '作業して', via: 'text' });
  await tool.started;
  expect(sendTurn({ text: 'うん', via: 'voice' })).toEqual({ turnId });
  expect(steerEvents()).toEqual([]);
  tool.release();
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '済み' }));
});
