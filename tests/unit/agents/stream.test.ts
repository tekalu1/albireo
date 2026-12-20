import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentStreamEvent } from '@shared/agent';
import { DEFAULT_AGENT, NEXUS_MODEL } from '@shared/agent';
import { loadSettings, saveSettings } from '../../../src/main/store/settings';
import { clearTools, registerTool } from '../../../src/main/tools/registry';
import { instructions, registerAgent, sendTurn, subscribeStream } from '../../../src/main/agents';
import { noteUsage } from '../../../src/main/agents/connections';
import { QUIET_EN, QUIET_JA } from '../../../src/main/agents/speech';
import { SILENT_EN, SILENT_JA } from '../../../src/main/agents/silence';
import { broadcast } from '../../../src/main/ipc/handle';
import * as decision from '../../../src/main/fast/decision';

const handlers = vi.hoisted(() => new Map<string, Function>());
const findClaude = vi.hoisted(() => vi.fn<() => string | undefined>());
// CLI が入っているかは試す PC で変わるので、既定は本物の判定のまま、試験ごとに差し替えられるようにする
const findCli = vi.hoisted(() => vi.fn());
vi.mock('../../../src/main/agents/claude-path', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/main/agents/claude-path')>();
  findCli.mockImplementation(actual.findCli);
  return { ...actual, findClaude, findCli };
});
const dir = mkdtempSync(join(tmpdir(), 'albireo-agent-'));
vi.mock('electron', () => ({ app: { getPath: () => dir, once: vi.fn() }, shell: { openExternal: vi.fn() } }));
vi.mock('../../../src/main/agents/claude-spawn.ts?modulePath', () => ({ default: 'test' }));
vi.mock('../../../src/main/app-ipc', () => ({ setAppState: vi.fn() }));
vi.mock('../../../src/main/computer', () => ({
  beginComputerTurn: async () => {}, endComputerTurn: () => {}, computerGuide: () => '', computerToolDefs: () => [],
  computerShellEnv: () => null, SERVER_NAME: 'albireo_computer', toolActivity: () => ({}), setShellEndHandler: () => {},
  checkStopResumeGuard: () => undefined,
}));
vi.mock('../../../src/main/ipc/handle', () => ({
  handle: (channel: string, fn: Function) => handlers.set(channel, fn), broadcast: vi.fn(),
}));
vi.mock('../../../src/main/workspace', () => ({
  workspacePrompt: async () => '', registerWorkspaceTools: vi.fn(), onWorkspaceMove: vi.fn(), resetDelivered: vi.fn(),
}));

registerAgent();
const events: AgentStreamEvent[] = [];
const unsubscribe = subscribeStream(event => events.push(event));
const file = join(dir, 'thread.jsonl');
writeFileSync(file, '{"role":"assistant","text":"前回"}\n{"role":');
beforeEach(() => {
  findClaude.mockReturnValue('local/claude.exe');
  events.length = 0;
  handlers.get('agent:save')!([{ ...DEFAULT_AGENT, kind: 'openai-compatible' }]);
  vi.stubEnv('FIREWORKS_API_KEY', 'test-only');
  vi.stubEnv('OPENROUTER_API_KEY', '');
});
afterEach(() => {
  vi.useRealTimers();
  noteUsage(DEFAULT_AGENT, 'limit', 0);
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
      { tool_calls: [{ index: 0, id: 'one', function: { name: 'mcp__albireo_computer__test_time', arguments: '{"city":' } }] },
      { tool_calls: [{ index: 0, function: { arguments: '"東京"}' } }] },
    ))
    .mockResolvedValueOnce(stream({ content: '正' }, { content: '午です' }));
  vi.stubGlobal('fetch', fetchMock);
  const { turnId } = sendTurn({ text: '何時？', via: 'voice' });
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '正午です' }));
  expect(events.map(e => e.type)).toEqual(['start', 'tool', 'tool', 'delta', 'delta', 'end']);
  expect(run).toHaveBeenCalledWith({ city: '東京' }, expect.objectContaining({ turnId }));
  const body = JSON.parse(fetchMock.mock.calls[1][1].body);
  expect(body.messages[0].content).toContain('language of the latest user message');
  expect(body.messages[0].content).toContain('live voice conversation');
  // 道具の結果は Pleiad Agent の MCP の結果の形（JSON）で渡る
  expect(body.messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'one' });
  expect(JSON.parse(body.messages.at(-1).content).data.response.content).toEqual([{ type: 'text', text: '12:00' }]);
  expect(body.model).toEqual(DEFAULT_AGENT.model);
  expect(handlers.get('agent:history')!().map((message: { text: string }) => message.text)).toEqual(['前回', '何時？', '正午です']);
  expect(readFileSync(file, 'utf8')).toContain('\n{"id":');
  expect(readFileSync(file, 'utf8')).not.toContain('test-only');
  // 呼んだ道具と、始まり・終わりの時刻・入力・結果を返事の記録に残す（Pleiad の toolCalls の at・endAt・input・result）
  const [timed] = handlers.get('agent:history')!().at(-1).toolCalls;
  expect(timed).toEqual({ name: 'test_time', at: expect.any(Number), endAt: expect.any(Number),
    input: { city: '東京' }, result: { text: '12:00' } });
  expect(timed.endAt).toBeGreaterThanOrEqual(timed.at);
});

it('差分は読み上げの購読へ流し、画面の窓へはブロードキャストしない', async () => {
  vi.mocked(broadcast).mockClear();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(stream({ content: '一' }, { content: '二' })));
  sendTurn({ text: '差分', via: 'voice' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '一二' }));
  expect(events.filter(e => e.type === 'delta').map(e => e.type === 'delta' && e.text)).toEqual(['一', '二']);
  expect(vi.mocked(broadcast).mock.calls.some(([channel, e]) => channel === 'agent:stream' && (e as AgentStreamEvent).type === 'delta')).toBe(false);
  expect(vi.mocked(broadcast)).toHaveBeenCalledWith('agent:stream', expect.objectContaining({ type: 'start' }));
});

it('文の調子の印は、割れて届いても agent:stream・履歴のどこにも残さず剥がし、文ごとと全体の調子として渡す', async () => {
  const run = vi.fn(async () => 'ok');
  registerTool({ name: 'test_tone', description: '試し', inputSchema: { type: 'object' }, run });
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(stream(
      { content: '[[tone:alert]] 消えます。見ます [[to' },
      { tool_calls: [{ index: 0, id: 'one', function: { name: 'mcp__albireo_computer__test_tone', arguments: '{}' } }] },
    ))
    .mockResolvedValueOnce(stream(
      { content: '[[tone:high' }, { content: 'light]]結論は arr[0] です。[リンク](https://e.com)。[[to' },
      { content: 'ne:ask]] 進めますか？[[/to' }, { content: 'ne:ask]][[tone:off]][[tone:a' },
    ));
  vi.stubGlobal('fetch', fetchMock);
  const { turnId } = sendTurn({ text: '調べて', via: 'voice' });
  const text = '消えます。見ます [[to結論は arr[0] です。[リンク](https://e.com)。進めますか？';
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text, tone: 'ask' }));
  const deltas = events.filter((e): e is Extract<AgentStreamEvent, { type: 'delta' }> => e.type === 'delta');
  expect(deltas.map(e => e.text).join('')).toBe(text);
  expect(deltas.filter(e => e.tone).map(e => [e.tone, e.text])).toEqual([
    ['alert', '消えます。見ます '], ['highlight', '結論は arr[0] です。[リンク](https://e.com)。'], ['ask', '進めますか？'],
  ]);
  // 道具の前で、止めていた断片（印の頭かもしれない [[to）は本文として出し切る
  expect(events.map(e => e.type).indexOf('tool')).toBeGreaterThan(events.findIndex(e => e.type === 'delta' && e.text === '[[to'));
  expect(handlers.get('agent:history')!().at(-1).text).toBe(text);
  expect(readFileSync(file, 'utf8')).not.toMatch(/tone:/i);
  // 全エージェント共通の指示に、印の使い方が載る（割合・回数の上限は書かない）
  const system = JSON.parse(fetchMock.mock.calls[0][1].body).messages[0].content;
  expect(system).toContain('[[tone:alert]]');
  expect(system).toContain('[[tone:highlight]]');
  expect(system).toContain('[[tone:ask]]');
  expect(system).not.toMatch(/at most|only once|\d+ ?%/i);
});

it.each([
  ['[[tone:ask]]**進めますか？**', 'ask'],
  ['進め[[tone:ask]]ますか？', 'ask'],
  ['進めますか？[[tone:ask]]', 'ask'],
  ['進めますか？[[/tone:a', undefined],
  ['進めますか？[[tone:a', undefined],
])('確認の印を一文字ずつ受けても吹き出しに出さない（%s）', async (reply, tone) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(stream(...[...reply].map(content => ({ content })))));
  const { turnId } = sendTurn({ text: '確認して', via: 'voice' });
  const text = '進めますか？';
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text, tone }));
  expect(events.flatMap(e => e.type === 'delta' ? [e.text] : []).join('')).toBe(text);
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
  const system = JSON.parse(fetchMock.mock.calls[0][1].body).messages[0].content;
  expect(system).toContain('language of the latest user message');
  expect(system).not.toContain('live voice conversation');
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

const first = { ...DEFAULT_AGENT, id: 'first', kind: 'openai-compatible' as const };
const next = { ...first, id: 'next', model: 'second', level: 2 as const };

it.each([[412, 'billing'], [402, 'payment'], [403, 'plan']] as const)(
  'Fireworks が %i を返しても次の候補の返事だけを流し、設定には %s を知らせる', async (status, issue) => {
    const fallback = { ...next, secretRef: 'OPENAI_API_KEY', baseUrl: 'https://api.openai.com/v1' };
    vi.stubEnv('OPENAI_API_KEY', 'test-only');
    handlers.get('agent:save')!([first, fallback]);
    const mock = vi.fn().mockResolvedValueOnce(new Response('private details', { status }))
      .mockResolvedValueOnce(stream({ content: 'OK' }));
    vi.stubGlobal('fetch', mock);
    sendTurn({ text: '確認', via: 'text' });
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: 'OK' }));
    expect(events.map(e => e.type)).toEqual(['start', 'delta', 'end']);
    expect(events[0]).toMatchObject({ agentId: 'next' });
    expect(broadcast).toHaveBeenCalledWith('agent:fireworksIssue', issue);
    expect(mock).toHaveBeenCalledTimes(2);
  });

it.each([[412, 'billing'], [402, 'payment'], [403, 'plan']] as const)(
  'Fireworks の %i は全滅時にも直後の依頼にも原因だけを返し、鍵の交換で復帰する', async (status, issue) => {
    const mock = vi.fn().mockResolvedValueOnce(new Response('private details', { status }))
      .mockResolvedValueOnce(stream({ content: '復帰' }));
    vi.stubGlobal('fetch', mock);
    for (const text of ['確認', '再送']) {
      events.length = 0;
      sendTurn({ text, via: 'text' });
      await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'error', message: 'agent.error.' + issue }));
      expect(JSON.stringify(events)).not.toContain('private details');
    }
    expect(mock).toHaveBeenCalledOnce();
    vi.stubEnv('FIREWORKS_API_KEY', 'test-replaced');
    sendTurn({ text: '再確認', via: 'text' });
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '復帰' }));
  });

it('全候補の失敗時も、再送で通信の失敗した候補だけを試し直すときも、最後の通信失敗を主にして Fireworks の停止を添える', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'test-only');
  // 並びの順に試す（first → next）。
  handlers.get('agent:save')!([first, { ...next, secretRef: 'OPENAI_API_KEY', baseUrl: 'https://api.openai.com/v1' }]);
  const mock = vi.fn().mockResolvedValueOnce(new Response(null, { status: 412 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', mock);
  for (const text of ['確認', '再送']) {
    const { turnId } = sendTurn({ text, via: 'text' });
    await vi.waitFor(() => expect(events.at(-1)).toEqual({
      type: 'error', turnId, message: 'agent.error.net', supplement: 'agent.error.billing',
    }));
  }
  // 支払いの停止（412）は鍵が替わるまで飛ばし、通信の失敗（503）は Pleiad と同じく次の依頼へ持ち越さない
  expect(mock).toHaveBeenCalledTimes(3);
});

it('412 の後の画像処理失敗は本文に出し、エラーの生データを渡さず、次の文字の依頼を妨げない', async () => {
  vi.stubEnv('OTHER_API_KEY', 'test-only');
  handlers.get('agent:save')!([first, { ...next, secretRef: 'OTHER_API_KEY', baseUrl: 'https://other.example/v1' }]);
  const mock = vi.fn().mockResolvedValueOnce(new Response('Account suspended: usage limit', { status: 412 }))
    .mockResolvedValueOnce(Response.json({ error: { metadata: { raw: 'Could not process image. private details' } } }, { status: 400 }))
    .mockResolvedValueOnce(stream({ content: '復帰' }));
  vi.stubGlobal('fetch', mock);
  const { turnId } = sendTurn({ text: '画像を確認', via: 'text', attachments: ['data:image/png;base64,YQ=='] });
  await vi.waitFor(() => expect(events.at(-1)).toEqual({
    type: 'error', turnId, message: 'agent.error.image', supplement: 'agent.error.billing',
  }));
  expect(JSON.stringify(events)).not.toContain('private details');
  sendTurn({ text: 'こんにちは', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '復帰' }));
  expect(mock).toHaveBeenCalledTimes(3);
});

it.each([402, 429, 200])('Nexus の上限（HTTP %i）を支払いと混同せず、別のキーで返事を続ける', async status => {
  vi.stubEnv('OPENAI_API_KEY', 'test-only');
  handlers.get('agent:save')!([first, { ...next, secretRef: 'OPENAI_API_KEY', baseUrl: 'https://api.openai.com/v1' }]);
  const data = { error: { type: 'billing_error', message: '5-hour usage cap reached', code: 'usage_limit_reached' } };
  const mock = vi.fn().mockResolvedValueOnce(status === 200 ? new Response('data: ' + JSON.stringify(data) + '\n\n') : Response.json(data, { status }))
    .mockResolvedValueOnce(stream({ content: 'OK' }));
  vi.stubGlobal('fetch', mock);
  vi.mocked(broadcast).mockClear();
  sendTurn({ text: '確認', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: 'OK' }));
  expect(events.map(e => e.type)).toEqual(['start', 'delta', 'end']);
  expect(broadcast).not.toHaveBeenCalledWith('agent:fireworksIssue', 'payment');
  expect(mock).toHaveBeenCalledTimes(2);
});

it('Nexus の利用上限は接続試験でも会話でも limit のまま伝え、鍵の交換で復帰する', async () => {
  handlers.get('agent:save')!([first]);
  const mock = vi.fn().mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ error: { type: 'billing_error', message: '5-hour usage cap reached' } }, { status: 402 }));
  vi.stubGlobal('fetch', mock);
  expect(await handlers.get('agent:test')!({ id: first.id })).toEqual({ ok: false, error: 'limit', message: 'agent.error.limit' });
  const { turnId } = sendTurn({ text: '確認', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'error', turnId, message: 'agent.error.limit' }));
  expect(mock).toHaveBeenCalledTimes(2);
  vi.stubEnv('FIREWORKS_API_KEY', 'test-replaced');
  mock.mockResolvedValueOnce(stream({ content: '復帰' }));
  sendTurn({ text: '再確認', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '復帰' }));
});

it('接続に失敗したら次の候補に移り、次の依頼では失敗した候補も試し直す（通信の失敗は持ち越さない）', async () => {
  handlers.get('agent:save')!([first, next]);
  const fetchMock = vi.fn().mockRejectedValueOnce(new Error('test-only'))
    .mockResolvedValueOnce(stream({ content: '次の候補' }))
    .mockResolvedValueOnce(stream({ content: 'もう一度' }));
  vi.stubGlobal('fetch', fetchMock);
  for (const [text, agentId] of [['次の候補', 'next'], ['もう一度', 'first']]) {
    events.length = 0;
    sendTurn({ text, via: 'voice' });
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text }));
    expect(events.map(e => e.type)).toEqual(['start', 'delta', 'end']);
    expect(events[0]).toMatchObject({ agentId });
  }
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(events)).not.toContain('test-only');
});

it('応答を待つ時間では打ち切らない。止めるのは人の停止だけで、止めた後に届いた結果は混ぜない', async () => {
  handlers.get('agent:save')!([first, next]);
  vi.useFakeTimers();
  let release!: (response: Response) => void;
  const mock = vi.fn().mockReturnValueOnce(new Promise<Response>(resolve => { release = resolve; }));
  vi.stubGlobal('fetch', mock);
  const { turnId } = sendTurn({ text: '待つ', via: 'text' });
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(mock).toHaveBeenCalledOnce();
  expect(mock.mock.calls[0][1].signal.aborted).toBe(false);
  expect(events.some(e => e.type === 'error' || e.type === 'end')).toBe(false);
  handlers.get('agent:stop')!();
  await vi.advanceTimersByTimeAsync(1);
  expect(mock.mock.calls[0][1].signal.aborted).toBe(true);
  expect(events.at(-1)).toMatchObject({ type: 'end', turnId, text: '', stopped: true });
  release(stream({ content: '古い返事' }));
  await vi.advanceTimersByTimeAsync(1);
  expect(JSON.stringify(events)).not.toContain('古い返事');
  expect(mock).toHaveBeenCalledOnce();
});

it('登録が Fireworks の 1 件だけなら、つながらなかったときに同じ組で一度だけつなぎ直す', async () => {
  const fetchMock = vi.fn().mockRejectedValueOnce(new Error('test-only'))
    .mockResolvedValueOnce(stream({ content: 'つながった' }))
    .mockRejectedValueOnce(new Error('test-only')).mockRejectedValueOnce(new Error('test-only'));
  vi.stubGlobal('fetch', fetchMock);
  sendTurn({ text: '確認', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: 'つながった' }));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  sendTurn({ text: '再送', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'error', message: 'agent.error.net' }));
  expect(fetchMock).toHaveBeenCalledTimes(4);
});

it('長い道具の後に応答が途絶えても打ち切らず、道具を二重に実行しない', async () => {
  handlers.get('agent:save')!([first, next]);
  vi.useFakeTimers();
  const run = vi.fn(() => new Promise<string>(resolve => setTimeout(() => resolve('完了'), 15_000)));
  registerTool({ name: 'test_save', description: '保存', inputSchema: { type: 'object' }, run });
  const mock = vi.fn()
    .mockResolvedValueOnce(stream({ tool_calls: [{ index: 0, id: 'save', function: { name: 'mcp__albireo_computer__test_save', arguments: '{}' } }] }))
    .mockReturnValueOnce(new Promise(() => {}));
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: '保存', via: 'text' });
  await vi.advanceTimersByTimeAsync(15_001);
  expect(events.at(-1)).toMatchObject({ type: 'tool', phase: 'end' });
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(events.at(-1)).toMatchObject({ type: 'tool', phase: 'end' });
  expect(mock).toHaveBeenCalledTimes(2);
  expect(run).toHaveBeenCalledOnce();
  handlers.get('agent:stop')!();
});

it('道具が動いた後の通信切断では別の候補へやり直さない', async () => {
  handlers.get('agent:save')!([first, next]);
  const run = vi.fn(async () => '完了');
  registerTool({ name: 'test_save', description: '保存', inputSchema: { type: 'object' }, run });
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(stream({ tool_calls: [{ index: 0, id: 'save', function: { name: 'mcp__albireo_computer__test_save', arguments: '{}' } }] }))
    .mockRejectedValueOnce(new Error());
  vi.stubGlobal('fetch', fetchMock);
  sendTurn({ text: '保存', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'error', message: 'agent.error.net' }));
  expect(run).toHaveBeenCalledOnce();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('登録時は鍵の値を除き、重複した ID や別サービスへの鍵の転送を防ぐ', async () => {
  expect(() => handlers.get('agent:save')!([first, first])).toThrow('agent.error.model');
  handlers.get('agent:save')!([{ ...first, key: 'test-only', baseUrl: 'https://invalid.example/v1' }]);
  expect(JSON.stringify(handlers.get('agent:list')!())).not.toContain('test-only');
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  sendTurn({ text: 'どうぞ', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'error', message: 'agent.error.key' }));
  expect(fetchMock).not.toHaveBeenCalled();
});

it('上限に近いキーは同じキーを使う別候補でも飛ばし、別のキーの候補に進む', async () => {
  vi.stubEnv('OTHER_API_KEY', 'test-only');
  const other = { ...first, secretRef: 'OTHER_API_KEY', baseUrl: 'https://other.example/v1' };
  handlers.get('agent:save')!([other, { ...other, id: 'duplicate' }, next]);
  const response = stream({ content: '最初' });
  response.headers.set('x-ratelimit-limit-requests', '100');
  response.headers.set('x-ratelimit-remaining-requests', '15');
  const fetchMock = vi.fn().mockResolvedValueOnce(response).mockResolvedValueOnce(stream({ content: '次' }));
  vi.stubGlobal('fetch', fetchMock);
  for (const text of ['最初', '次']) {
    sendTurn({ text, via: 'text' });
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text }));
  }
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['https://other.example/v1/chat/completions', DEFAULT_AGENT.baseUrl + '/chat/completions']);
});

it('接続試験は Pleiad Agent の鍵、モデルの順に確かめ、道具や会話を送らない', async () => {
  const path = '/chat/completions';
  handlers.get('agent:save')!([{ ...first, enabled: false }]);
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json({}));
  vi.stubGlobal('fetch', fetchMock);
  const result = await handlers.get('agent:test')!({ id: first.id });
  expect(result).toEqual({ ok: true, ms: expect.any(Number) });
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([DEFAULT_AGENT.baseUrl + '/models', DEFAULT_AGENT.baseUrl + path]);
  const body = JSON.parse(fetchMock.mock.calls[1][1].body);
  expect(body.model).toBe(DEFAULT_AGENT.model);
  expect(body.messages).toEqual([{ role: 'user', content: 'Hi' }]);
  expect(body.tools).toBeUndefined();
  expect(events).toEqual([]);
});

it('一覧は保存した名前のまま返し、Claude Code の有無で名前も経路も差し替えない', () => {
  handlers.get('agent:save')!([DEFAULT_AGENT, next]);
  findClaude.mockReturnValue(undefined);
  expect(handlers.get('agent:list')!()).toEqual([DEFAULT_AGENT, next]);
  expect(handlers.has('agent:fireworks')).toBe(false);
});

const claudeCode = { ...DEFAULT_AGENT, id: 'claude', kind: 'claude-code' as const, label: 'Claude Code', model: '', secretRef: undefined, baseUrl: undefined };
it.each([false, true])('Claude Code が無い PC では notInstalled になり、次の候補へ進む（次の候補 %s）', async registered => {
  findClaude.mockReturnValue(undefined);
  findCli.mockReturnValue(undefined);
  const profiles = registered ? [claudeCode, first] : [claudeCode];
  handlers.get('agent:save')!(profiles);
  const fetchMock = vi.fn().mockResolvedValueOnce(stream({ content: 'Hello' }));
  vi.stubGlobal('fetch', fetchMock);
  expect(await handlers.get('agent:test')!({ id: claudeCode.id })).toMatchObject({ ok: false, error: 'notInstalled', message: 'agent.error.notInstalled' });
  sendTurn({ text: 'Hi', via: 'voice' });
  if (registered) {
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: 'Hello' }));
    expect(events[0]).toMatchObject({ agentId: first.id });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([DEFAULT_AGENT.baseUrl + '/chat/completions']);
  } else {
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'error', message: 'agent.error.notInstalled' }));
    expect(fetchMock).not.toHaveBeenCalled();
  }
  expect(loadSettings().agents).toEqual(profiles);
  findCli.mockReset();
});

const auto = { ...first, baseUrl: undefined, model: '', secretRef: 'OPENAI_API_KEY' };
it('CLI のエージェントは鍵を見ず、入っていなければ notInstalled を返す', async () => {
  vi.stubEnv('OPENAI_API_KEY', '');
  findCli.mockReturnValueOnce(undefined);
  expect(await handlers.get('agent:test')!({ agent: { ...auto, id: 'codex', kind: 'codex' } })).toMatchObject({ ok: false, error: 'notInstalled' });
});

it('使用率の通知は週の分だけ返し、期限切れ・鍵の交換・短時間の上限は不明とする', async () => {
  vi.stubEnv(auto.secretRef, 'test-only');
  const get = handlers.get('agent:usage')!;
  noteUsage(auto, 'five_hour', 95);
  expect((await get())[auto.secretRef]).toBeNull();
  noteUsage(auto, 'seven_day', 80, Date.now() - 1, 'test-only');
  expect((await get())[auto.secretRef]).toBeNull();
  noteUsage(auto, 'seven_day', 0, undefined, 'test-only');
  expect((await get())[auto.secretRef]).toBe(0);
  noteUsage(auto, 'seven_day', 84.99, undefined, 'test-only');
  expect((await get())[auto.secretRef]).toBe(84);
  vi.stubEnv(auto.secretRef, 'new-key');
  expect((await get())[auto.secretRef]).toBeNull();
  noteUsage(auto, 'five_hour', 0);
});

it('OpenRouter の週の使用率はキーごとに一度だけ取得し、棒と振り分けで同じ値を使う', async () => {
  const ref = 'OPENROUTER_API_KEY';
  vi.stubEnv(ref, 'week-test');
  const router = { ...auto, secretRef: ref, model: 'example' };
  const mock = vi.fn().mockResolvedValueOnce(Response.json({
    data: { limit_reset: 'weekly', limit: 20, limit_remaining: 3 },
  })).mockResolvedValueOnce(stream({ content: 'OK' }));
  vi.stubGlobal('fetch', mock);
  const get = handlers.get('agent:usage')!;
  const [usage] = await Promise.all([get(), get()]);
  expect(usage).toEqual({ [ref]: 85, FIREWORKS_API_KEY: null, ANTHROPIC_API_KEY: null, OPENAI_API_KEY: null });
  expect(mock.mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/key');
  handlers.get('agent:save')!([router, { ...router, id: 'shared' }, next]);
  sendTurn({ text: '確認', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end' }));
  expect(events[0]).toMatchObject({ agentId: next.id });
  expect(mock).toHaveBeenCalledTimes(2);
  vi.stubEnv(ref, 'month-test');
  mock.mockResolvedValueOnce(Response.json({ data: { limit_reset: 'monthly', limit: 10, usage_weekly: 6 } }));
  expect((await get())[ref]).toBeNull();
  vi.stubEnv(ref, 'offline');
  mock.mockRejectedValueOnce(new Error());
  expect((await get())[ref]).toBeNull();
});

it.each([
  ['OPENAI_API_KEY', 'https://api.openai.com/v1', 'gpt-9.2', 'gpt-8-mini', 'gpt-10-audio'],
  ['ANTHROPIC_API_KEY', 'https://api.anthropic.com/v1', 'claude-sonnet-9', 'claude-opus-8', 'claude-image-9'],
  ['OPENROUTER_API_KEY', 'https://openrouter.ai/api/v1', 'anthropic/claude-opus-9', 'openai/gpt-8', 'openai/gpt-9-codex'],
])('モデル未指定なら %s の一覧から最新の汎用モデルを試す', async (secretRef, base, model, older, special) => {
  vi.stubEnv(secretRef, 'test-only');
  const native = secretRef === 'ANTHROPIC_API_KEY';
  handlers.get('agent:save')!([{ ...auto, secretRef }]);
  const data = [older, model, special].map((id, i) => native
    ? { id, created_at: new Date(i * 1000).toISOString() } : { id, created: i });
  const mock = vi.fn().mockResolvedValueOnce(Response.json({ data })).mockImplementation(() => Response.json({}));
  vi.stubGlobal('fetch', mock);
  expect(await handlers.get('agent:test')!({ id: auto.id })).toMatchObject({ ok: true });
  expect(mock.mock.calls[0]).toMatchObject([base + '/models' + (native ? '?limit=1000' : ''), { method: 'GET' }]);
  // Anthropic の一覧は Anthropic の形の認証、会話は OpenAI 互換の口（Bearer）
  expect(mock.mock.calls[0][1].headers).toEqual(native ? { 'x-api-key': 'test-only', 'anthropic-version': '2023-06-01' } : { Authorization: 'Bearer test-only' });
  expect(mock.mock.calls.at(-1)![0]).toBe(base + '/chat/completions');
  expect(mock.mock.calls.at(-1)![1].headers.get('Authorization')).toBe('Bearer test-only');
  expect(JSON.parse(mock.mock.calls.at(-1)![1].body).model).toBe(model);
});

it('未指定のまま送っても一覧を使い、汎用モデルを取得できなければ入力を求める', async () => {
  vi.stubEnv(auto.secretRef, 'test-only');
  handlers.get('agent:save')!([auto]);
  const mock = vi.fn().mockResolvedValueOnce(Response.json({ data: [{ id: 'gpt-12' }] }))
    .mockResolvedValueOnce(stream({ content: 'OK' })).mockResolvedValueOnce(Response.json({ data: [{ id: 'gpt-image-1' }] }))
    .mockRejectedValueOnce(new Error()).mockResolvedValueOnce(new Response('', { status: 401 }));
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: '確認', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: 'OK' }));
  expect(JSON.parse(mock.mock.calls[1][1].body).model).toBe('gpt-12');
  for (const error of ['model', 'model', 'key']) {
    expect(await handlers.get('agent:test')!({ id: auto.id })).toMatchObject({ ok: false, error });
  }
  expect(mock).toHaveBeenCalledTimes(5);
});

it.each([
  [401, 200, 'key'], [403, 200, 'plan'], [200, 403, 'plan'], [200, 404, 'model'], [200, 503, 'net'], [502, 200, 'net'],
  [200, 412, 'billing'], [402, 200, 'payment'],
])('接続試験で HTTP %i → %i なら %s のみを返す', async (key, model, error) => {
  const fetchMock = vi.fn().mockResolvedValueOnce(new Response('test-only', { status: key }))
    .mockResolvedValueOnce(new Response('test-only', { status: model }))
    .mockResolvedValueOnce(new Response('test-only', { status: model }));
  vi.stubGlobal('fetch', fetchMock);
  expect(await handlers.get('agent:test')!({ id: DEFAULT_AGENT.id })).toEqual({
    ok: false, error: ['plan', 'billing', 'payment'].includes(String(error)) ? 'billing' : error, message: 'agent.error.' + error,
  });
  expect(fetchMock).toHaveBeenCalledTimes(key !== 200 ? 1 : 2);
  expect(loadSettings().agents[0].model).toBe(DEFAULT_AGENT.model);
});

/** 接続先がこのキーではモデルを使えないと返す形（Fireworks の Nexus のプランのキー・従量のキーの両方） */
const refused = () => Response.json({ error: { code: 'FORBIDDEN', param: 'model', message: 'Model is not included.' } }, { status: 403 });
const models = (mock: ReturnType<typeof vi.fn>, from = 0) => mock.mock.calls.slice(from)
  .filter(([url]) => String(url).endsWith('/chat/completions')).map(([, init]) => JSON.parse(init.body).model);

it('接続試験で既定のモデルが断られたら次の候補を試し、通ったものを保存せずに会話で使う', async () => {
  vi.stubEnv('FIREWORKS_API_KEY', 'test-nexus-plan');
  handlers.get('agent:save')!([DEFAULT_AGENT, next]);
  const mock = vi.fn().mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(refused()).mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(stream({ content: 'Hello' }));
  vi.stubGlobal('fetch', mock);
  expect(await handlers.get('agent:test')!({ id: DEFAULT_AGENT.id })).toMatchObject({ ok: true });
  expect(models(mock)).toEqual([DEFAULT_AGENT.model, NEXUS_MODEL]);
  expect(loadSettings().agents.map(a => a.model)).toEqual([DEFAULT_AGENT.model, next.model]);
  sendTurn({ text: 'Hi', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: 'Hello' }));
  expect(models(mock, 3)).toEqual([NEXUS_MODEL]);
});

it('会話で既定のモデルが断られたら同じ要求を次の候補で送り直し、ほかのエージェントへ移らない', async () => {
  vi.stubEnv('FIREWORKS_API_KEY', 'test-nexus-turn');
  vi.stubEnv('OPENAI_API_KEY', 'test-only');
  handlers.get('agent:save')!([first, { ...next, secretRef: 'OPENAI_API_KEY', baseUrl: 'https://api.openai.com/v1' }]);
  const mock = vi.fn().mockResolvedValueOnce(refused()).mockResolvedValueOnce(stream({ content: 'Nexus' }));
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: '確認', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: 'Nexus' }));
  expect(events[0]).toMatchObject({ agentId: 'first' });
  expect(models(mock)).toEqual([DEFAULT_AGENT.model, NEXUS_MODEL]);
  expect(broadcast).not.toHaveBeenCalledWith('agent:fireworksIssue', 'plan');
});

it('人が選んだモデルが断られたら、停止とせず、ほかのエージェントへ黙って移らずに伝える', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'test-only');
  handlers.get('agent:save')!([next, { ...first, id: 'other', secretRef: 'OPENAI_API_KEY', baseUrl: 'https://api.openai.com/v1', model: 'gpt-12' }]);
  const mock = vi.fn().mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(refused())
    .mockResolvedValueOnce(refused()).mockResolvedValueOnce(stream({ content: 'ほか' }));
  vi.stubGlobal('fetch', mock);
  vi.mocked(broadcast).mockClear();
  expect(await handlers.get('agent:test')!({ id: next.id })).toEqual({ ok: false, error: 'model', message: 'agent.error.refused' });
  const { turnId } = sendTurn({ text: '確認', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'error', turnId, message: 'agent.error.refused' }));
  expect(models(mock)).toEqual([next.model, next.model]);
  expect(broadcast).not.toHaveBeenCalledWith('agent:fireworksIssue', expect.anything());
});

it.each([
  ['Your Nexus plan has ended. Resubscribe at https://fireworks.ai', 'ended'],
  ['Payment required', 'payment'],
])('402 の本文「%s」は %s として伝える', async (message, issue) => {
  vi.stubEnv('FIREWORKS_API_KEY', 'test-ended'); // 支払いの停止は鍵ごとに残るので、ほかの試験と鍵を分ける
  const mock = vi.fn().mockResolvedValueOnce(Response.json({ error: { code: 'PAYMENT_REQUIRED', message } }, { status: 402 }));
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: '確認', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'error', message: 'agent.error.' + issue }));
});

it('手で選んだ Fireworks モデルの 403 はプランの制限を伝え、Nexus に替えない', async () => {
  handlers.get('agent:save')!([next]);
  const mock = vi.fn().mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(new Response(null, { status: 403 }));
  vi.stubGlobal('fetch', mock);
  expect(await handlers.get('agent:test')!({ id: next.id })).toMatchObject({ ok: false, error: 'billing', message: 'agent.error.plan' });
  expect(mock).toHaveBeenCalledTimes(2);
  expect(loadSettings().agents[0].model).toBe(next.model);
});

it('初回設定の段を更新した直後に順序を反映し、追加・削除を各段に反映する', async () => {
  const initial = loadSettings().routing;
  try {
    handlers.get('agent:save')!([first, next]);
    const tiers = { light: ['next', 'first'], normal: ['next'], heavy: ['first'] };
    saveSettings({ routing: { skipAt: 85, split: true, tiers } });
    const mock = vi.fn().mockResolvedValueOnce(stream({ content: '有効' }))
      .mockResolvedValueOnce(stream({ content: '変更後' }));
    vi.stubGlobal('fetch', mock);
    sendTurn({ text: '初回', via: 'text' });
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '有効' }));
    expect(events[0]).toMatchObject({ type: 'start', agentId: 'next' });
    events.length = 0;
    saveSettings({ routing: { skipAt: 85, split: true, tiers: { ...tiers, light: ['first', 'next'] } } });
    sendTurn({ text: '並べ替え', via: 'text' });
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '変更後' }));
    expect(events[0]).toMatchObject({ type: 'start', agentId: 'first' });
    handlers.get('agent:save')!([first, { ...next, id: 'new' }]);
    expect(loadSettings().routing.tiers).toEqual({ light: ['first'], normal: ['new'], heavy: ['first'] });
  } finally { saveSettings({ routing: { ...initial, split: initial.split, tiers: initial.tiers } }); }
});

it('仕事ごとに分けないときは 1 つの並びだけで試し、難しさを判定しない。保存で並びに増えた候補を足す', async () => {
  const initial = loadSettings().routing;
  try {
    vi.stubEnv('OPENROUTER_API_KEY', 'judge-key');
    handlers.get('agent:save')!([first, next]);
    saveSettings({ routing: { skipAt: 85, split: false, list: ['next', 'first'], tiers: { light: ['first'], normal: ['first'], heavy: ['first'] } } });
    const mock = vi.fn().mockResolvedValueOnce(stream({ content: '一つの並び' }));
    vi.stubGlobal('fetch', mock);
    sendTurn({ text: '難しい仕事', via: 'text' });
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '一つの並び' }));
    expect(events[0]).toMatchObject({ type: 'start', agentId: 'next' });
    // 判定（OpenRouter の decisions）は呼ばない
    expect(mock.mock.calls.map(([url]) => String(url))).toEqual([DEFAULT_AGENT.baseUrl + '/chat/completions']);
    handlers.get('agent:save')!([first, next, { ...next, id: 'third' }]);
    expect(loadSettings().routing.list).toEqual(['next', 'first', 'third']);
    handlers.get('agent:save')!([first, { ...next, id: 'third' }]);
    expect(loadSettings().routing.list).toEqual(['first', 'third']);
  } finally { saveSettings({ routing: { ...initial, split: initial.split, list: initial.list, tiers: initial.tiers } }); }
});

it('接続試験で鍵を拒否された候補は試し直しに成功するまで直後の振り分けから外す', async () => {
  handlers.get('agent:save')!([first, next]);
  const fetchMock = vi.fn().mockResolvedValueOnce(new Response('', { status: 401 }))
    .mockResolvedValueOnce(stream({ content: '予備' }))
    .mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(stream({ content: '復帰' }));
  vi.stubGlobal('fetch', fetchMock);
  for (const [ok, id, text] of [[false, 'next', '予備'], [true, 'first', '復帰']]) {
    events.length = 0;
    expect((await handlers.get('agent:test')!({ id: first.id })).ok).toBe(ok);
    sendTurn({ text: String(text), via: 'text' });
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text }));
    expect(events[0]).toMatchObject({ agentId: id });
  }
});

function callTool(name: string, input = {}) {
  return stream({tool_calls:[{index:0,id:'action',function:{name,arguments:JSON.stringify(input)}}]});
}

it('操作後の続行宣言を同じ会話に戻し、実行済みの操作や人の発言を増やさない', async () => {
  using available = vi.spyOn(decision, 'decisionAvailable').mockReturnValue(true);
  using judge = vi.spyOn(decision, 'decide').mockResolvedValue({
    ok: true, ms: 0, json: { answers: { proceed: { type: 'noul', noul: 1 } } },
  });
  const run = vi.fn(async () => 'ok');
  registerTool({ name: 'test_read', description: '読む', inputSchema: { type: 'object' }, run });
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(callTool('mcp__albireo_computer__test_read', { page: 'a' }))
    .mockResolvedValueOnce(stream({ content: '途中です。続けて' }, { content: '確認してみます。' }))
    .mockResolvedValueOnce(callTool('mcp__albireo_computer__test_read', { page: 'b' }))
    .mockResolvedValueOnce(stream({ content: '確認しました。' }));
  vi.stubGlobal('fetch', fetchMock);
  const { turnId } = sendTurn({ text: '両方読んで', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', turnId }));
  expect(run).toHaveBeenCalledTimes(2);
  expect(run).toHaveBeenNthCalledWith(1, { page: 'a' }, expect.objectContaining({ turnId }));
  expect(run).toHaveBeenNthCalledWith(2, { page: 'b' }, expect.objectContaining({ turnId }));
  const messages = JSON.parse(fetchMock.mock.calls[2][1].body).messages;
  expect(messages.at(-2).content).toContain('続けて確認してみます。');
  expect(handlers.get('agent:history')!().slice(-2).map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
});

it('画面とプレビューの印・手順の題は設定言語で書くよう音声と文字の両方で伝える', () => {
  const character = { name: 'アルビレオ', persona: 'polite', note: '' } as Parameters<typeof instructions>[0];
  for (const via of ['voice', 'text'] as const) {
    for (const [lang, language] of [['en', 'English'], ['ja', 'Japanese']] as const) {
      expect(instructions(character, via, undefined, lang)).toContain(`screen and preview annotation labels, comments and step titles in ${language}`);
    }
  }
});

it('音声でも文字でも、個人情報・署名には人の指定を求め、印で文字を隠さないよう案内する', () => {
  const character = { name: 'アルビレオ', persona: 'polite', note: '' } as Parameters<typeof instructions>[0];
  for (const via of ['voice', 'text'] as const) {
    const guide = instructions(character, via);
    expect(guide).toMatch(/personal information.*only when the user explicitly requests it/);
    expect(guide).toContain('signature only when the user specifies one');
    expect(guide).toContain('outlines and labels to keep the text readable');
  }
});

it('指示は成功時に黙り、必要なときだけ一言で話す方針を含む', () => {
  const text = instructions({ name: 'アルビレオ', persona: 'polite', note: '' } as Parameters<typeof instructions>[0], 'text');
  expect(text).toContain('say nothing by default');
  expect(text).toContain('no preamble');
  expect(text).toContain('Do not narrate steps in progress');
});

it('Pleiad Agent の既定の決まり（道具を使わずにしたと言わない・宣言だけで終えない）と、動いているエージェントとモデルの事実を含む（#24）', () => {
  const character = { name: 'アルビレオ', persona: 'polite', note: '' } as Parameters<typeof instructions>[0];
  const text = instructions(character, 'text', { ...DEFAULT_AGENT, id: 'a', model: 'auto' });
  expect(text).toContain('Do not claim you did');
  expect(text).toContain('you must call the tools that do it before giving the final answer');
  expect(text).toContain('Do not end a turn with phrases like');
  expect(text).toContain(`the agent "${DEFAULT_AGENT.label}" with the model "auto"`);
  expect(instructions(character, 'text', { ...DEFAULT_AGENT, id: 'c', kind: 'claude-code', label: 'Claude Code', model: '' }))
    .toContain('the agent "Claude Code" with that agent\'s default model');
  // 声のときも、短い言葉の返事を雑談として道具を使わずに終えない
  expect(instructions(character, 'voice')).not.toContain('Do not use tools');
});

it('声のときも黙る方針を上書きせず、話すときの形と、聞き違いを候補を挙げて確かめることを足す', () => {
  const character = { name: 'アルビレオ', persona: 'polite', note: '' } as Parameters<typeof instructions>[0];
  const voice = instructions(character, 'voice');
  expect(voice).toContain('say nothing by default');
  expect(voice).toContain('When you speak, start with one short spoken sentence');
  expect(voice).not.toContain('This is a live voice conversation. Start with');
  expect(voice).toContain('mishearings');
  expect(voice).toContain('closest-sounding candidates');
  expect(instructions(character, 'text')).not.toContain('mishearings');
});

it('日本語の利用者には日本語の静かに話す指示を渡し、英語には英語を渡す', () => {
  const character = { name: 'アルビレオ', persona: 'polite', note: '' } as Parameters<typeof instructions>[0];
  const ja = instructions(character, 'text', undefined, 'ja');
  expect(ja).toContain('column headings, row labels, descriptions and notes in Japanese');
  expect(instructions(character, 'text', undefined, 'en')).toContain('column headings, row labels, descriptions and notes in English');
  expect(ja).toContain(QUIET_JA);
  expect(ja).not.toContain(QUIET_EN);
  expect(instructions(character, 'text', undefined, 'en')).toContain(QUIET_EN);
});

it('声のときだけ、頼みでない発話には [[no-reply]] だけを返す指示を足す。作業や画面の指摘（「絵の大きさが違うみたい」の類）は黙らず直す頼みと書く', () => {
  const character = { name: 'アルビレオ', persona: 'polite', note: '' } as Parameters<typeof instructions>[0];
  const voice = instructions(character, 'voice');
  expect(voice).toContain('reply with only [[no-reply]]');
  expect(voice).toContain('is a request to fix it');
  expect(voice).toContain('the picture size looks wrong');
  expect(instructions(character, 'text')).not.toContain('[[no-reply]]');
});

it('日本語の利用者には、日本語の静かに話す指示と日本語の黙る指示がそろって渡る', () => {
  const character = { name: 'アルビレオ', persona: 'polite', note: '' } as Parameters<typeof instructions>[0];
  const ja = instructions(character, 'voice', undefined, 'ja');
  expect(ja).toContain(QUIET_JA);
  expect(ja).toContain(SILENT_JA);
  expect(ja).not.toContain(SILENT_EN);
  expect(instructions(character, 'voice', undefined, 'en')).toContain(SILENT_EN);
});

it('[[no-reply]] だけの返事は、字幕にも読み上げにも出さず、細切れでも同じ', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(stream({ content: '[[no-' }, { content: 'reply]]' })));
  const { turnId } = sendTurn({ text: 'ええと', via: 'voice' });
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '' }));
  expect(events.some(e => e.type === 'delta')).toBe(false);
  expect(handlers.get('agent:history')!().at(-1)).toMatchObject({ role: 'user', text: 'ええと' });
});

it.each(['うん', 'ハハハ', 'はい。'])('相づちや笑い声だけの発話には返事をしない (%s)', async text => {
  const mock = vi.fn();
  vi.stubGlobal('fetch', mock);
  const { turnId } = sendTurn({ text, via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '' }));
  expect(mock).not.toHaveBeenCalled();
});
