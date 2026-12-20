// 作業中に足した頼み（すぐ送り直す）・中断の記録・［続ける］（承認済み 2026-12-17。Pleiad の途中送信・中断の記録・再開の写し）
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentSteerEvent, AgentStreamEvent } from '@shared/agent';
import { DEFAULT_AGENT } from '@shared/agent';
import { clearTools, registerTool } from '../../../src/main/tools/registry';
import { registerAgent, sendTurn, subscribeStream } from '../../../src/main/agents';
import { stopAll } from '../../../src/main/stop-all';
import { broadcast } from '../../../src/main/ipc/handle';

const claude = vi.hoisted(() => vi.fn<(turn: import('../../../src/main/agents/turn').Turn) => Promise<void>>());
vi.mock('../../../src/main/agents/claude', () => ({ runClaude: claude }));

const handlers = vi.hoisted(() => new Map<string, Function>());
const shellEnd = vi.hoisted(() => ({ fn: undefined as ((prompt: string) => void) | undefined }));
vi.mock('../../../src/main/agents/claude-path', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/main/agents/claude-path')>(), findClaude: () => 'local/claude.exe',
}));
const dir = mkdtempSync(join(tmpdir(), 'albireo-stop-'));
vi.mock('electron', () => ({ app: { getPath: () => dir, once: vi.fn() } }));
vi.mock('../../../src/main/app-ipc', () => ({ setAppState: vi.fn() }));
vi.mock('../../../src/main/computer', () => ({
  beginComputerTurn: vi.fn(async () => {}), endComputerTurn: () => {}, computerGuide: () => '', computerToolDefs: () => [],
  computerShellEnv: () => null, SERVER_NAME: 'albireo_computer', toolActivity: () => ({}),
  checkStopResumeGuard: () => undefined,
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
  claude.mockReset();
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

it('作業中に送った頼みは、走っている道具と応答を取り消してすぐ送り直す', async () => {
  const tool = slowTool();
  const mock = vi.fn()
    .mockResolvedValueOnce(stream(call('test_slow', '{"target":"会議室"}')))
    .mockResolvedValueOnce(stream({ content: '水曜で探し直します' }));
  vi.stubGlobal('fetch', mock);
  const { turnId } = sendTurn({ text: '火曜で会議室をとって', via: 'text' });
  await tool.started;
  const res = sendTurn({ text: 'やっぱり水曜にして', via: 'text' });
  expect(res.turnId).toBe(turnId);
  expect(res.steer).toBeTruthy();
  await vi.waitFor(() => expect(steerEvents()).toEqual([{ id: res.steer, state: 'delivered' }]));
  expect(events.filter(e => e.type === 'user')).toEqual([{ type: 'user', turnId }]);
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '水曜で探し直します' }));
  expect(events.filter(e => e.type === 'start')).toHaveLength(1);
  expect(events.filter(e => e.type === 'end' && e.stopped)).toHaveLength(0);
  expect(JSON.stringify(body(mock, 1).messages)).toContain('やっぱり水曜にして');
  expect(history().map(m => m.text)).toEqual(['火曜で会議室をとって', 'やっぱり水曜にして', '水曜で探し直します']);
  const trace = readFileSync(join(dir, 'logs', 'main.log'), 'utf8')
    .split('\n').filter(line => line.includes(turnId)).join('\n');
  expect(trace.match(/turn\.(redirect|interrupted|recorded|retry)/g)).toEqual([
    'turn.redirect', 'turn.interrupted', 'turn.recorded', 'turn.retry',
  ]);
  expect(trace).toContain(res.steer);
  expect(trace).not.toMatch(/会議室|水曜/);
});
it('作業中に声で続けて足した頼みは、置き換えず 1 件ずつ会話に残して送り直す', async () => {
  const first = slowTool('test_first');
  const mock = vi.fn()
    .mockResolvedValueOnce(stream(call('test_first')))
    .mockResolvedValue(stream({ content: '閉じました' }));
  vi.stubGlobal('fetch', mock);
  const { turnId } = sendTurn({ text: '資料を開いて', via: 'text' });
  await first.started;
  const one = sendTurn({ text: '表を探して', via: 'voice' });
  const two = sendTurn({ text: '探索をやめて', via: 'voice' });
  const three = sendTurn({ text: '資料を閉じて', via: 'voice' });
  expect([one.turnId, two.turnId, three.turnId]).toEqual([turnId, turnId, turnId]);
  expect(new Set([one.steer, two.steer, three.steer]).size).toBe(3);
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '閉じました' }));
  const userTexts = history().filter(m => m.role === 'user').map(m => m.text).slice(-4);
  expect(userTexts).toEqual(['資料を開いて', '表を探して', '探索をやめて', '資料を閉じて']);
  const sent = JSON.stringify(body(mock, 1).messages);
  for (const text of userTexts.slice(1)) expect(sent).toContain(text);
  expect(steerEvents().filter(e => e.id === three.steer).map(e => e.state)).toEqual(['delivered']);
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
  expect(body(mock, 2).messages.at(-1)).toEqual({ role: 'user', content: expect.stringContaining('ジョブ sh-2 が終わりました（終了コード 0）') });
  expect(events).toContainEqual(expect.objectContaining({ type: 'delta', text: 'テストも終わりました。' }));
});

it('ジョブの通知に黙る印を返すと、吹き出しと読み上げに何も流さず空の返事で終える', async () => {
  const mock = vi.fn().mockResolvedValueOnce(stream({ content: '[[no-reply]]' }));
  vi.stubGlobal('fetch', mock);
  shellEnd.fn!('ジョブ sh-3 が終わりました');
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '' }));
  expect(body(mock, 0).messages.at(-1).content).toContain('[[no-reply]]');
  expect(events.filter(e => e.type === 'delta')).toEqual([]);
});

it('ジョブの通知で道具を使った後の返事が空なら、吹き出しと読み上げに何も流さない', async () => {
  const tool = slowTool();
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(stream(call('test_slow')))
    .mockResolvedValueOnce(stream({ content: '' })));
  shellEnd.fn!('ジョブ sh-4 が終わりました');
  await tool.started;
  tool.release();
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '' }));
  expect(events.filter(e => e.type === 'delta')).toEqual([]);
});

it('返事を書いている途中に足した頼みは、その応答を取り消して同じ回で送り直す', async () => {
  const mock = vi.fn();
  vi.stubGlobal('fetch', mock);
  let steer: string | undefined;
  mock.mockImplementationOnce(async () => {
    steer = sendTurn({ text: 'あと、15 時も', via: 'voice' }).steer;
    return stream({ content: '10 時をとりました。' });
  }).mockResolvedValueOnce(stream({ content: '15 時もとりました。' }));
  const { turnId } = sendTurn({ text: '10 時をとって', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', turnId }));
  expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '15 時もとりました。' });
  expect(events.filter(e => e.type === 'end')).toHaveLength(1);
  expect(JSON.stringify(body(mock, 1).messages)).toContain('あと、15 時も');
  expect(steerEvents().map(e => e.state)).toEqual(['delivered']);
  expect(steer).toBeTruthy();
});
it('送り直しの準備中に止めたら、続けるで保留と停止したコマンドを一度だけ渡す', async () => {
  const tool = slowTool('run');
  const mock = vi.fn().mockResolvedValueOnce(stream(call('run', '{"command":"build"}')))
    .mockResolvedValueOnce(stream({ content: '確認します' }));
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: 'ビルドして', via: 'text' });
  await tool.started;
  const computer = await import('../../../src/main/computer');
  const signal = vi.mocked(computer.beginComputerTurn).mock.lastCall![1];
  const { steer } = sendTurn({ text: '出力も確認して', via: 'voice' });
  expect(signal.aborted).toBe(true);
  handlers.get('agent:stop')!();
  expect(steerEvents()).toEqual([{ id: steer, state: 'held' }]);
  expect(events.at(-1)).toMatchObject({ type: 'end', stopped: true });
  handlers.get('agent:resume')!();
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '確認します' }));
  const messages = body(mock, 1).messages;
  expect(messages.at(-2).content).toContain('止めたツール');
  expect(messages.at(-2).content).toContain('利用者が中断した');
  expect(messages.at(-2).content).not.toContain('追加された言葉から判断');
  expect(messages.at(-2).content).toContain('build');
  expect(messages.at(-2).content).not.toContain('jobId:');
  expect(messages.at(-1).content).toBe('出力も確認して');
  expect(history().filter(m => m.text === '出力も確認して')).toHaveLength(1);
});

it('停止処理が戻るまでにモデルの HTTP 要求を取り消す', async () => {
  const mock = vi.fn().mockImplementation((_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason));
  }));
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: '確認して', via: 'text' });
  await vi.waitFor(() => expect(mock).toHaveBeenCalled());
  handlers.get('agent:stop')!();
  expect(mock.mock.calls[0][1].signal.aborted).toBe(true);
  expect(history().at(-1)).toMatchObject({ text: '', stopped: { reason: 'user' } });
  expect(events.at(-1)).toMatchObject({ type: 'end', stopped: true });
});

it('シェル実行中の吹き出し停止は、停止元を記録だけに残し、返事に文を足さない', async () => {
  registerTool({ name: 'test_read', description: '確認', inputSchema: { type: 'object' }, run: async () => 'ok' });
  const tool = slowTool('run');
  const mock = vi.fn().mockResolvedValueOnce(stream(call('test_read', '{"title":"画面を確認"}')))
    .mockResolvedValueOnce(stream(call('run'))).mockResolvedValueOnce(stream({ content: '再開します' }));
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: '確認して実行', via: 'text' });
  await tool.started;
  stopAll('bubble');
  expect(history().at(-1)).toMatchObject({
    text: '',
    stopped: { source: 'bubble', shellActive: true },
  });
  handlers.get('agent:resume')!();
  await vi.waitFor(() => expect(mock).toHaveBeenCalledTimes(3));
  const note = body(mock, 2).messages.at(-2).content;
  expect(note).toContain('利用者が中断した');
  expect(note).not.toContain('吹き出しの停止ボタン');
  expect(note).not.toContain('シェルの実行中');
  expect(note).not.toContain('合成入力');
});

it('声の停止指示は送り直さず停止元を記録する', async () => {
  const tool = slowTool();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(stream(call('test_slow'))));
  sendTurn({ text: '確認', via: 'text' });
  await tool.started;
  sendTurn({ text: '止めて。', via: 'voice' });
  expect(history().at(-1)).toMatchObject({ stopped: { source: 'voice' } });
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
  expect(JSON.stringify(body(mock, 2).messages).match(/- computer_click: 予約する/g)).toHaveLength(1);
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

it('送り直しの頼みが届いた後に止めても、保留に戻さず中断の記録を残す', async () => {
  const tool = slowTool();
  const mock = vi.fn()
    .mockResolvedValueOnce(stream(call('test_slow')))
    .mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
    }));
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: '火曜にとって', via: 'text' });
  await tool.started;
  const { steer } = sendTurn({ text: 'やっぱり水曜', via: 'text' });
  await vi.waitFor(() => expect(mock).toHaveBeenCalledTimes(2));
  expect(steerEvents()).toEqual([{ id: steer, state: 'delivered' }]);
  handlers.get('agent:stop')!();
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', stopped: true }));
  expect(steerEvents()).toEqual([{ id: steer, state: 'delivered' }]);
  expect(history().some(m => m.role === 'user' && m.text === 'やっぱり水曜')).toBe(true);
});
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

it.each(['直後', 'PC 操作の準備中'])('初回の送信%sに足した声は元の頼みと一緒に渡し、中断を記録しない', async timing => {
  const computer = await import('../../../src/main/computer');
  const mock = vi.fn().mockResolvedValue(stream({ content: '表示しました' }));
  vi.stubGlobal('fetch', mock);
  const offset = history().length;
  let markReady!: () => void;
  const ready = new Promise<void>(resolve => { markReady = resolve; });
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  if (timing === 'PC 操作の準備中') {
    vi.mocked(computer.beginComputerTurn).mockImplementationOnce(async () => {
      markReady();
      await waiting;
    });
  }
  sendTurn({ text: '表を開いて', via: 'voice' });
  if (timing === 'PC 操作の準備中') await ready;
  sendTurn({ text: '合計を表示して', via: 'voice' });
  release();
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '表示しました' }));
  expect(mock).toHaveBeenCalledOnce();
  expect(body(mock, 0).messages.at(-1).content).toContain('表を開いて\n\n合計を表示して');
  expect(history().slice(offset).map(m => m.text)).toEqual(['表を開いて', '合計を表示して', '表示しました']);
  expect(events.filter(e => e.type === 'start')).toHaveLength(1);
});

it('初回の準備中に停止したら最初の頼みを保留し、次の送信で先に渡す', async () => {
  const mock = vi.fn().mockResolvedValue(stream({ content: '集計しました' }));
  vi.stubGlobal('fetch', mock);
  const offset = history().length;
  sendTurn({ text: '表を集計して', via: 'voice' });
  handlers.get('agent:stop')!();
  expect(steerEvents().map(e => e.state)).toEqual(['held']);
  expect(history()).toHaveLength(offset);
  sendTurn({ text: '列ごとに', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '集計しました' }));
  expect(mock).toHaveBeenCalledOnce();
  expect(body(mock, 0).messages.at(-1).content).toContain('表を集計して\n\n列ごとに');
  expect(history().slice(offset).map(m => m.text)).toEqual(['表を集計して', '列ごとに', '集計しました']);
});

it('Claude Code の応答準備中に声を足したら、未完の会話に戻らず一覧を続けて取得できる', async () => {
  handlers.get('agent:save')!([{ ...DEFAULT_AGENT, kind: 'claude-code' }]);
  registerTool({ name: 'content_list', description: '一覧', inputSchema: { type: 'object' }, run: async () => '[]' });
  const results: unknown[] = [];
  claude.mockImplementationOnce(async turn => {
    turn.onSession?.('unfinished');
    await new Promise<void>(resolve => turn.signal.addEventListener('abort', () => resolve()));
  }).mockImplementationOnce(async turn => {
    for (let i = 0; i < 2; i++) results.push(await turn.runTool('content_list', {}));
    turn.delta('Done.');
  });
  const { turnId } = sendTurn({ text: 'Draft an email.', via: 'voice' });
  await vi.waitFor(() => expect(claude).toHaveBeenCalledOnce());
  sendTurn({ text: 'Leave it as a draft.', via: 'voice' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: 'Done.' }));
  expect(claude.mock.calls[0][0].signal.aborted).toBe(true);
  expect(results).toEqual(Array(2).fill({ parts: [{ type: 'text', text: '[]' }] }));
  const trace = readFileSync(join(dir, 'logs', 'main.log'), 'utf8')
    .split('\n').filter(line => line.includes(turnId) && line.includes('turn.retryTool'));
  expect(trace).toHaveLength(2);
  for (const line of trace) {
    expect(line).toContain('content_list');
    expect(line).toContain('"aborted":false');
    expect(line).not.toContain('[]');
  }
  const retry = claude.mock.calls[1][0];
  expect(retry.resume).toBeUndefined();
  expect(retry.note).toBeUndefined();
  expect(retry.prompt).toContain('Draft an email.\n\nLeave it as a draft.');
});

it('Claude Code の道具が動いていれば中断を伝え、次の道具は新しい信号で動かす', async () => {
  handlers.get('agent:save')!([{ ...DEFAULT_AGENT, kind: 'claude-code' }]);
  const tool = slowTool();
  registerTool({ name: 'content_list', description: '一覧', inputSchema: { type: 'object' }, run: async () => '[]' });
  claude.mockImplementationOnce(async turn => {
    turn.onSession?.('in-progress');
    await turn.runTool('test_slow', {});
  }).mockImplementationOnce(async turn => {
    await turn.runTool('content_list', {});
    turn.delta('Done.');
  });
  sendTurn({ text: 'Draft an email.', via: 'voice' });
  await tool.started;
  sendTurn({ text: 'Leave it as a draft.', via: 'voice' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: 'Done.' }));
  expect(claude.mock.calls[0][0].signal.aborted).toBe(true);
  const retry = claude.mock.calls[1][0];
  expect(retry.resume?.id).toBe('in-progress');
  expect(retry.note).toContain('test_slow');
});
