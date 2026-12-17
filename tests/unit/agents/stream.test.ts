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
import { withPageText } from '../../../src/main/agents/browser-read';
import { broadcast } from '../../../src/main/ipc/handle';

const handlers = vi.hoisted(() => new Map<string, Function>());
const findClaude = vi.hoisted(() => vi.fn<() => string | undefined>());
vi.mock('../../../src/main/agents/claude-path', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/main/agents/claude-path')>(), findClaude,
}));
const dir = mkdtempSync(join(tmpdir(), 'albireo-agent-'));
vi.mock('electron', () => ({ app: { getPath: () => dir, once: vi.fn() } }));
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
  lines.push('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\r\n\r\n');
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
  expect(body.messages[0].content).toContain('language of the latest user message');
  expect(body.messages[0].content).toContain('live voice conversation');
  expect(body.messages.at(-1)).toEqual({ role: 'tool', content: '12:00', tool_call_id: 'one' });
  expect(body.model).toEqual(DEFAULT_AGENT.model);
  expect(handlers.get('agent:history')!().map((message: { text: string }) => message.text)).toEqual(['前回', '何時？', '正午です']);
  expect(readFileSync(file, 'utf8')).toContain('\n{"id":');
  expect(readFileSync(file, 'utf8')).not.toContain('test-only');
});

it('道具を呼ばずに終わらず、道具の結果を確かめてからモデルが返すまで続ける。過去の結果に「古い」と付けない', async () => {
  const run = vi.fn(async () => '窓を出しました');
  for (const name of ['content_draw', 'content_list', 'content_open']) {
    registerTool({ name, description: name, inputSchema: { type: 'object' }, run });
  }
  const mock = vi.fn();
  vi.stubGlobal('fetch', mock);
  for (let i = 1; i <= 2; i++) {
    mock.mockResolvedValueOnce(stream({
      tool_calls: [{ index: 0, id: 'open', function: { name: 'content_open', arguments: '{"demo":"lp"}' } }],
    })).mockResolvedValueOnce(stream({ content: '出しました c' + i }));
    const { turnId } = sendTurn({ text: '画像の窓を出して', via: 'text' });
    await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '出しました c' + i }));
    const first = JSON.parse(mock.mock.calls.at(-2)![1].body);
    expect(first.tool_choice).toBeUndefined();
    expect(first.tools.map((t: { function: { name: string } }) => t.function.name)).toEqual(['content_draw', 'content_list', 'content_open']);
    expect(JSON.parse(mock.mock.calls.at(-1)![1].body).tool_choice).toBeUndefined();
    if (i > 1) {
      expect(first.messages.at(-2).content).not.toContain('stale');
      expect(first.messages.at(-2).content).toContain('出しました c' + (i - 1));
    }
    expect(first.messages.at(-1).content).toBe('画像の窓を出して');
    expect(handlers.get('agent:history')!().at(-1).text).toBe('出しました c' + i);
    expect(run).toHaveBeenCalledTimes(i);
  }
});

it('注釈の回に必須の道具を無視しても、未実行の「出しました」を流さない', async () => {
  registerTool({ name: 'content_draw', description: '描く', inputSchema: {}, run: async () => 'ok' });
  registerTool({ name: 'content_open', description: '開く', inputSchema: {}, run: async () => 'ok' });
  registerTool({ name: 'content_list', description: '一覧', inputSchema: {}, run: async () => 'ok' });
  const folder = join(dir, 'albireo-content');
  mkdirSync(folder, { recursive: true });
  const path = join(folder, 'c19-123.png');
  writeFileSync(path, 'test');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(stream({ content: '出しました' })));
  sendTurn({ text: '画像の窓を出して', via: 'text', attachments: [path] });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'error', message: 'agent.error.tool' }));
  expect(events.some(e => e.type === 'delta')).toBe(false);
});

it('注釈の回に渡していない道具は実行せず、一覧をモデルに返し呼び出しと結果を記録する', async () => {
  const run = vi.fn(async () => 'ok');
  for (const name of ['content_draw', 'content_list', 'content_open', 'content_close']) {
    registerTool({ name, description: name, inputSchema: { type: 'object' }, run });
  }
  const folder = join(dir, 'albireo-content');
  mkdirSync(folder, { recursive: true });
  const path = join(folder, 'c17-123.png');
  writeFileSync(path, 'test');
  const mock = vi.fn().mockResolvedValueOnce(stream({
    tool_calls: [{ index: 0, id: 'call', function: { name: 'content_close', arguments: '{}' } }],
  })).mockResolvedValueOnce(stream({ content: '確認' }));
  vi.stubGlobal('fetch', mock);
  const { turnId } = sendTurn({ text: '印をつけて', via: 'text', attachments: [path] });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'error', message: 'agent.error.tool' }));
  const summary = 'この回では使えない道具です。使える道具は content_draw、content_list、content_open です。';
  expect(JSON.parse(mock.mock.calls[1][1].body).messages.at(-1)).toEqual({ role: 'tool', tool_call_id: 'call', content: summary });
  expect(events.filter(e => e.type === 'tool')).toEqual([
    { type: 'tool', turnId, name: 'content_close', phase: 'start' },
    { type: 'tool', turnId, name: 'content_close', phase: 'end', summary },
  ]);
  expect(run).not.toHaveBeenCalled();
});

it('ブラウザーのページには見出し・要素に加えて本文とタイトルを付け、尋ね方で変えない', async () => {
  const signal = new AbortController().signal;
  const snapshot = { url: 'https://site.test/', headings: [], elements: [] };
  const original = JSON.stringify(snapshot);
  const read = vi.fn(async (): Promise<{ url: string; title: string; heading?: string; text: string }> =>
    ({ url: snapshot.url, title: 'Title', heading: 'Heading', text: 'Paragraph' }));
  expect(JSON.parse(String(await withPageText('browser_open', original, signal, read))))
    .toEqual({ url: snapshot.url, elements: [], headingText: 'Heading', title: 'Title', text: 'Paragraph' });
  expect(read).toHaveBeenCalledOnce();
  expect(await withPageText('browser_snapshot', JSON.stringify({ ...snapshot, text: 'Already read' }), signal, read))
    .toBe(JSON.stringify({ ...snapshot, text: 'Already read' }));
  expect(read).toHaveBeenCalledOnce();
  read.mockResolvedValueOnce({ url: 'https://other.test/', title: 'Other', text: 'Private' });
  expect(await withPageText('browser_snapshot', original, signal, read)).toBe(original);
  expect(await withPageText('computer_windows', original, signal, read)).toBe(original);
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

it('言い足しは応答中も終了直後も直前の往復だけを置き換え、次の送信と保存に重複を残さない', async () => {
  const before = [...handlers.get('agent:history')!()];
  let release!: (response: Response) => void;
  const fetchMock = vi.fn().mockReturnValueOnce(new Promise<Response>(resolve => { release = resolve; }))
    .mockResolvedValueOnce(stream({ content: '途中の答え' }))
    .mockResolvedValueOnce(stream({ content: '最後の答え' }));
  vi.stubGlobal('fetch', fetchMock);
  const first = sendTurn({ text: '明日', via: 'voice' });
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  sendTurn({ text: '明日の予定', via: 'voice', replaceLast: true });
  expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
  expect(events.filter(e => e.turnId === first.turnId).map(e => e.type)).toEqual(['start', 'end']);
  release(stream({ content: '遅い答え' }));
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '途中の答え' }));
  const text = '明日の予定を朝だけ';
  sendTurn({ text, via: 'voice', replaceLast: true });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '最後の答え' }));
  const messages = JSON.parse(fetchMock.mock.calls[2][1].body).messages;
  expect(messages.slice(1)).toEqual([...before.map(({ role, text, context }) => ({
    role, content: role === 'assistant' && context ? (text ? text + '\n\n' + context : context) : text,
  })), { role: 'user', content: text }]);
  const saved = readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  expect(saved).toEqual([...before, expect.objectContaining({ role: 'user', text, via: 'voice' }),
    expect.objectContaining({ role: 'assistant', text: '最後の答え' })]);
  expect(handlers.get('agent:history')!()).toEqual(saved);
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

it('全候補の失敗時も、全候補を飛ばす再送時も、最後の通信失敗を主にして Fireworks の停止を添える', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'test-only');
  // 登録順の逆に試す（段 1 の first → 段 2 の next）。
  handlers.get('agent:save')!([{ ...next, secretRef: 'OPENAI_API_KEY', baseUrl: 'https://api.openai.com/v1' }, first]);
  const mock = vi.fn().mockResolvedValueOnce(new Response(null, { status: 412 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', mock);
  for (const text of ['確認', '再送']) {
    const { turnId } = sendTurn({ text, via: 'text' });
    await vi.waitFor(() => expect(events.at(-1)).toEqual({
      type: 'error', turnId, message: 'agent.error.net', supplement: 'agent.error.billing',
    }));
  }
  expect(mock).toHaveBeenCalledTimes(2);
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
  handlers.get('agent:save')!([{ ...first, model: NEXUS_MODEL }, { ...next, secretRef: 'OPENAI_API_KEY', baseUrl: 'https://api.openai.com/v1' }]);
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
  handlers.get('agent:save')!([{ ...first, model: NEXUS_MODEL }]);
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

it('接続に失敗したら次の候補に移り、直後の依頼でも失敗した候補を飛ばす', async () => {
  handlers.get('agent:save')!([first, next]);
  const fetchMock = vi.fn().mockRejectedValueOnce(new Error('test-only'))
    .mockResolvedValueOnce(stream({ content: '次の候補' }))
    .mockResolvedValueOnce(stream({ content: 'もう一度' }));
  vi.stubGlobal('fetch', fetchMock);
  for (const text of ['次の候補', 'もう一度']) {
    events.length = 0;
    sendTurn({ text, via: 'voice' });
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text }));
    expect(events.map(e => e.type)).toEqual(['start', 'delta', 'end']);
    expect(events[0]).toMatchObject({ agentId: 'next' });
  }
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(events)).not.toContain('test-only');
});

it('無応答なら 4 秒で次へ移り、中断に応じない接続先の結果を混ぜない', async () => {
  handlers.get('agent:save')!([first, next]);
  vi.useFakeTimers();
  let release!: (response: Response) => void;
  const mock = vi.fn().mockReturnValueOnce(new Promise<Response>(resolve => { release = resolve; }))
    .mockResolvedValueOnce(stream({ content: '次です' }));
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: '待たない', via: 'text' });
  await vi.advanceTimersByTimeAsync(3999);
  expect(mock).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  expect(mock.mock.calls[0][1].signal.aborted).toBe(true);
  expect(events[0]).toMatchObject({ type: 'start', agentId: next.id });
  expect(events.at(-1)).toMatchObject({ type: 'end', text: '次です' });
  release(stream({ content: '古い返事' }));
  await vi.advanceTimersByTimeAsync(1);
  expect(events.map(e => e.type)).toEqual(['start', 'delta', 'end']);
});

it('道具の実行時間は接続待ちに含めず、実行後に応答が途絶えても二重に実行しない', async () => {
  handlers.get('agent:save')!([first, next]);
  vi.useFakeTimers();
  const run = vi.fn(() => new Promise<string>(resolve => setTimeout(() => resolve('完了'), 15_000)));
  registerTool({ name: 'test_save', description: '保存', inputSchema: { type: 'object' }, run });
  const mock = vi.fn()
    .mockResolvedValueOnce(stream({ tool_calls: [{ index: 0, id: 'save', function: { name: 'test_save', arguments: '{}' } }] }))
    .mockReturnValueOnce(new Promise(() => {}));
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: '保存', via: 'text' });
  await vi.advanceTimersByTimeAsync(15_001);
  expect(events.at(-1)).toMatchObject({ type: 'tool', phase: 'end' });
  await vi.advanceTimersByTimeAsync(12_000);
  expect(events.at(-1)).toMatchObject({ type: 'error', message: 'agent.error.net' });
  expect(mock).toHaveBeenCalledTimes(2);
  expect(run).toHaveBeenCalledOnce();
});

it('道具が動いた後の通信切断では別の候補へやり直さない', async () => {
  handlers.get('agent:save')!([first, next]);
  const run = vi.fn(async () => '完了');
  registerTool({ name: 'test_save', description: '保存', inputSchema: { type: 'object' }, run });
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(stream({ tool_calls: [{ index: 0, id: 'save', function: { name: 'test_save', arguments: '{}' } }] }))
    .mockRejectedValueOnce(new Error());
  vi.stubGlobal('fetch', fetchMock);
  sendTurn({ text: '保存', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'error', message: 'agent.error.net' }));
  expect(run).toHaveBeenCalledOnce();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('PC 操作は会話で選んだモデルから分け、Fireworks 直結の道具で実行する', async () => {
  handlers.get('agent:save')!([next]);
  const run = vi.fn(async () => '確認した窓');
  registerTool({ name: 'computer_windows', description: '窓', inputSchema: { type: 'object' }, run });
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(stream({ tool_calls: [{ index: 0, id: 'delegate', function: { name: 'computer_use', arguments: '{"task":"窓を確認"}' } }] }))
    .mockResolvedValueOnce(stream({ tool_calls: [{ index: 0, id: 'action', function: { name: 'computer_windows', arguments: '{}' } }] }))
    .mockResolvedValueOnce(stream({ content: '窓を確認しました' }))
    .mockResolvedValueOnce(stream({ content: '確認済みです' }));
  vi.stubGlobal('fetch', fetchMock);
  sendTurn({ text: '窓を確認', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '確認済みです' }));
  expect(run).toHaveBeenCalledOnce();
  const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));
  expect(bodies.map(b => b.model)).toEqual(['second', DEFAULT_AGENT.model, DEFAULT_AGENT.model, 'second']);
  const toolNames = (b: { tools: { function: { name: string } }[] }) => b.tools.map(t => t.function.name);
  expect(toolNames(bodies[0])).toContain('computer_use');
  expect(toolNames(bodies[1])).toEqual(['computer_windows']);
  expect(toolNames(bodies[2])).toEqual(['computer_windows']);
  expect(toolNames(bodies[3])).toContain('computer_use');
  expect(JSON.stringify(bodies[3])).not.toContain('確認した窓');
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

it.each([
  ['fireworks', '/messages'], ['openai-compatible', '/chat/completions'],
])('接続試験は %s の鍵、モデルの順に確かめ、道具や会話を送らない', async (kind, path) => {
  handlers.get('agent:save')!([{ ...first, kind, enabled: false }]);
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

it('初回設定と一覧は実際の経路を示し、一覧を保存しても Claude Code の登録は残る', () => {
  handlers.get('agent:save')!([DEFAULT_AGENT, next]);
  const display = handlers.get('agent:fireworks')!;
  const list = handlers.get('agent:list')!;
  expect(display()).toMatchObject({ direct: false, label: DEFAULT_AGENT.label, note: '' });
  findClaude.mockReturnValue(undefined);
  expect(display()).toMatchObject({
    claudeInstalled: false, direct: true, label: 'Fireworks Ultra-fast（直接）', note: expect.stringContaining('Claude Code'),
  });
  expect(list()).toEqual([{ ...DEFAULT_AGENT, label: display().label }, next]);
  handlers.get('agent:save')!(list());
  expect(loadSettings().agents).toEqual([DEFAULT_AGENT, next]);
  findClaude.mockReturnValue('local/claude.exe');
  expect(list()[0].label).toBe(DEFAULT_AGENT.label);
  expect(JSON.stringify(display())).not.toContain('local/claude.exe');
});

it.each([false, true])('Claude Code 未導入時は元の設定を保ち直結する（直結の登録 %s）', async registered => {
  findClaude.mockReturnValue(undefined);
  const profiles = registered ? [DEFAULT_AGENT, first] : [DEFAULT_AGENT];
  handlers.get('agent:save')!(profiles);
  const fetchMock = vi.fn().mockResolvedValueOnce(stream({ content: 'Hello' }));
  vi.stubGlobal('fetch', fetchMock);
  expect(await handlers.get('agent:test')!({ id: DEFAULT_AGENT.id })).toMatchObject({
    ok: false, message: 'agent.error.notInstalled',
  });
  sendTurn({ text: 'Hi', via: 'voice' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: 'Hello' }));
  expect(events[0]).toMatchObject({ agentId: registered ? first.id : DEFAULT_AGENT.id });
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([DEFAULT_AGENT.baseUrl + '/chat/completions']);
  expect(loadSettings().agents).toEqual(profiles);
});

const auto = { ...first, baseUrl: undefined, model: '', secretRef: 'OPENAI_API_KEY' };
it('Codex の鍵がない場合は既存のログインを使わず、次の候補へ進む', async () => {
  vi.stubEnv('OPENAI_API_KEY', '');
  handlers.get('agent:save')!([{ ...auto, kind: 'codex' }, next]);
  const mock = vi.fn().mockResolvedValueOnce(stream({ content: '予備' }));
  vi.stubGlobal('fetch', mock);
  expect(await handlers.get('agent:test')!({ id: auto.id })).toMatchObject({ ok: false, error: 'key' });
  sendTurn({ text: '確認', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '予備' }));
  expect(events[0]).toMatchObject({ type: 'start', agentId: next.id });
  expect(mock.mock.calls.map(([url]) => url)).toEqual([DEFAULT_AGENT.baseUrl + '/chat/completions']);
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
  handlers.get('agent:save')!([{ ...auto, secretRef, kind: native ? 'claude-code' : auto.kind }]);
  const data = [older, model, special].map((id, i) => native
    ? { id, created_at: new Date(i * 1000).toISOString() } : { id, created: i });
  const mock = vi.fn().mockResolvedValueOnce(Response.json({ data })).mockImplementation(() => Response.json({}));
  vi.stubGlobal('fetch', mock);
  expect(await handlers.get('agent:test')!({ id: auto.id })).toMatchObject({ ok: true });
  expect(mock.mock.calls[0]).toMatchObject([base + '/models', { method: 'GET' }]);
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
  expect(fetchMock).toHaveBeenCalledTimes(key !== 200 ? 1 : model === 403 ? 3 : 2);
  expect(loadSettings().agents[0].model).toBe(DEFAULT_AGENT.model);
});

it.each(['fireworks', 'openai-compatible'])('接続試験で %s の既定モデルだけが拒否されたら Nexus を試し保存する', async kind => {
  handlers.get('agent:save')!([{ ...DEFAULT_AGENT, kind }, next]);
  const mock = vi.fn().mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(new Response(null, { status: 403 })).mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(stream({ content: 'Hello' }));
  vi.stubGlobal('fetch', mock);
  expect(await handlers.get('agent:test')!({ id: DEFAULT_AGENT.id })).toMatchObject({ ok: true });
  expect(mock.mock.calls.slice(1).map(([, init]) => JSON.parse(init.body).model)).toEqual([DEFAULT_AGENT.model, NEXUS_MODEL]);
  expect(loadSettings().agents.map(a => a.model)).toEqual([NEXUS_MODEL, next.model]);
  const display = handlers.get('agent:fireworks')!;
  expect(display()).toMatchObject({ direct: kind === 'openai-compatible', modelName: 'Nexus', note: '' });
  findClaude.mockReturnValue(undefined);
  expect(display().label).toBe('Fireworks Nexus（直接）');
  expect(handlers.get('agent:list')!()[0]).toMatchObject({ model: NEXUS_MODEL, label: display().label });
  sendTurn({ text: 'Hi', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: 'Hello' }));
  expect(JSON.parse(mock.mock.calls[3][1].body).model).toBe(NEXUS_MODEL);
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
    saveSettings({ routing: { skipAt: 85, tiers } });
    const mock = vi.fn().mockResolvedValueOnce(stream({ content: '有効' }))
      .mockResolvedValueOnce(stream({ content: '変更後' }));
    vi.stubGlobal('fetch', mock);
    sendTurn({ text: '初回', via: 'text' });
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '有効' }));
    expect(events[0]).toMatchObject({ type: 'start', agentId: 'next' });
    events.length = 0;
    saveSettings({ routing: { skipAt: 85, tiers: { ...tiers, light: ['first', 'next'] } } });
    sendTurn({ text: '並べ替え', via: 'text' });
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '変更後' }));
    expect(events[0]).toMatchObject({ type: 'start', agentId: 'first' });
    handlers.get('agent:save')!([first, { ...next, id: 'new' }]);
    expect(loadSettings().routing.tiers).toEqual({ light: ['first'], normal: ['new'], heavy: ['first'] });
  } finally { saveSettings({ routing: { ...initial, tiers: initial.tiers } }); }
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

it('指示は成功時に黙り、必要なときだけ一言で話す方針を含む', () => {
  const text = instructions({ name: 'アルビレオ', persona: 'polite', note: '' } as Parameters<typeof instructions>[0], 'text');
  expect(text).toContain('say nothing by default');
  expect(text).toContain('no preamble');
  expect(text).toContain('Do not narrate steps in progress');
});

it('道具の成功だけでは回を終えず、モデルが道具を呼ばずに返すまで続ける', async () => {
  handlers.get('agent:save')!([{ ...DEFAULT_AGENT, kind: 'openai-compatible' }]);
  const open = vi.fn(async () => JSON.stringify({ opened: 'mspaint', window: 1 }));
  const draw = vi.fn(async () => 'ok: dragged');
  const shot = vi.fn(async () => 'image');
  registerTool({ name: 'computer_open', description: '起動', inputSchema: {}, run: open });
  registerTool({ name: 'computer_drag', description: '描く', inputSchema: {}, run: draw });
  registerTool({ name: 'computer_screenshot', description: '画面写し', inputSchema: {}, run: shot });
  const mock = vi.fn()
    .mockResolvedValueOnce(callTool('computer_open', { app: 'mspaint' }))
    .mockResolvedValueOnce(callTool('computer_drag', { window: 1, start: { x: 100, y: 100 }, end: { x: 800, y: 800 } }))
    .mockResolvedValueOnce(callTool('computer_screenshot', { window: 1 }))
    .mockResolvedValueOnce(stream());
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: 'ペイントで線を描いて', via: 'voice' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '' }));
  expect(open).toHaveBeenCalledOnce();
  expect(draw).toHaveBeenCalledOnce();
  expect(shot).toHaveBeenCalledOnce();
  expect(mock).toHaveBeenCalledTimes(4);
  expect(events.some(e => e.type === 'delta')).toBe(false);
  for (const [, opts] of mock.mock.calls) {
    const body = JSON.parse(String(opts?.body));
    expect(body.tool_choice).toBeUndefined();
    expect(body.tools.map((t: { function: { name: string } }) => t.function.name)).toEqual(
      expect.arrayContaining(['computer_open', 'computer_drag', 'computer_screenshot']));
  }
});

it('追記の照合が取れた後も、モデルが道具を呼ばずに返すまで続ける', async () => {
  handlers.get('agent:save')!([{ ...DEFAULT_AGENT, kind: 'openai-compatible' }]);
  for (const name of ['computer_windows', 'computer_elements', 'computer_type']) {
    registerTool({ name, description: name, inputSchema: {}, run: async () => 'ok: verified input matches exactly' });
  }
  const mock = vi.fn().mockResolvedValueOnce(callTool('computer_type', { window: 1, n: 2, text: '一文' }))
    .mockResolvedValueOnce(stream());
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: 'メモ帳の内容を消さず、一文足して', via: 'voice' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '' }));
  expect(events.some(e => e.type === 'delta')).toBe(false);
  expect(mock).toHaveBeenCalledTimes(2);
});

it('操作が長引くと10秒で短く一度だけ実況し、応答しない道具を中断する。次の依頼にはすぐ答える', async () => {
  vi.useFakeTimers();
  let signal: AbortSignal | undefined;
  registerTool({name:'computer_open',description:'起動',inputSchema:{},run:(_,ctx)=>{
    signal=ctx.signal;
    return new Promise<string>(()=>{});
  }});
  const mock = vi.fn().mockResolvedValueOnce(callTool('computer_open',{app:'notepad'}))
    .mockResolvedValueOnce(stream({content:'次の依頼です。'}));
  vi.stubGlobal('fetch',mock);
  const {turnId}=sendTurn({text:'メモ帳を開いて',via:'voice'});
  await vi.advanceTimersByTimeAsync(9999);
  expect(events.at(-1)).toMatchObject({type:'tool',phase:'start'});
  await vi.advanceTimersByTimeAsync(1);
  expect(events.at(-1)).toEqual({type:'delta',turnId,text:'確認しています。'});
  await vi.advanceTimersByTimeAsync(13000);
  // computer_open は窓が出るまで長めに待つので、18 秒では打ち切らない。
  expect(signal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(7000);
  expect(signal?.aborted).toBe(true);
  expect(events.at(-1)).toMatchObject({type:'end',text:expect.stringContaining('確認できなかった')});
  sendTurn({text:'次',via:'voice'});
  await vi.advanceTimersByTimeAsync(100);
  expect(events.at(-1)).toMatchObject({type:'end',text:'次の依頼です。'});
  expect(events.filter(e=>e.turnId===turnId&&e.type==='end')).toHaveLength(1);
});

it.each([['computer.uia',3],['[]',5]] as const)('同じ一覧・失敗が続いても再試行を打ち切って返答する (%s)',async (result,count)=>{
  const run = vi.fn(async () => result);
  registerTool({name:'computer_windows',description:'一覧',inputSchema:{},run});
  vi.stubGlobal('fetch',vi.fn(async()=>callTool('computer_windows')));
  sendTurn({text:'エクスプローラーの中身を確認して',via:'voice'});
  await vi.waitFor(()=>expect(events.at(-1)).toMatchObject({type:'end',text:expect.stringContaining('確認できなかった')}));
  expect(run).toHaveBeenCalledTimes(count);
});

it('起動の確認が取れないときは成功と読まず、モデルに窓の確認を続けさせる',async ()=>{
  handlers.get('agent:save')!([{ ...DEFAULT_AGENT, kind: 'openai-compatible' }]);
  const open = vi.fn(async ()=>JSON.stringify({opened:'ペイント',window:null,unverified:true}));
  const windows = vi.fn(async ()=>JSON.stringify([{window:1,title:'無題 - ペイント'}]));
  registerTool({name:'computer_open',description:'起動',inputSchema:{},run:open});
  registerTool({name:'computer_windows',description:'一覧',inputSchema:{},run:windows});
  const fetch = vi.fn().mockResolvedValueOnce(callTool('computer_open',{app:'ペイント'}))
    .mockResolvedValueOnce(callTool('computer_windows'))
    .mockResolvedValueOnce(stream({content:'窓の一覧を確かめました。'}));
  vi.stubGlobal('fetch',fetch);
  sendTurn({text:'ペイント開いてみて。',via:'voice'});
  await vi.waitFor(()=>expect(events.at(-1)).toMatchObject({type:'end',text:'窓の一覧を確かめました。'}));
  expect(open).toHaveBeenCalledOnce();
  expect(windows).toHaveBeenCalledOnce();
  // 道具の成功後もモデルが返すまで推論を続ける。
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('道具を呼ばずに成功と言う返事は外に出さず、黙って終える', async () => {
  handlers.get('agent:save')!([{ ...DEFAULT_AGENT, kind: 'openai-compatible' }]);
  const run = vi.fn(async () => JSON.stringify({opened:'メモ帳',window:1}));
  registerTool({name:'computer_open',description:'起動',inputSchema:{},run});
  registerTool({name:'computer_type',description:'入力',inputSchema:{},run});
  registerTool({name:'computer_windows',description:'一覧',inputSchema:{},run});
  const mock = vi.fn(async (_url: string, _opts?: RequestInit) => stream({ content: 'メモ帳が開き、一文追記しました。' }));
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: 'メモ帳を開いて一文追記', via: 'voice' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '' }));
  expect(events.filter(e => e.type === 'delta').some(e => String(e.text).includes('追記しました'))).toBe(false);
  expect(run).not.toHaveBeenCalled();
  // 道具を呼ばない回は一度だけ続きを促し、それでも道具を呼ばなければ黙る。
  expect(mock).toHaveBeenCalledTimes(2);
  const first = JSON.parse(String(mock.mock.calls[0][1]?.body));
  expect(first.tool_choice).toBeUndefined();
  const retry = JSON.parse(String(mock.mock.calls[1][1]?.body));
  expect(retry.messages.at(-1).content).toContain('No tool has been called yet');
});

it('道具を呼んだ後は、モデルの返事をそのまま返して終える', async () => {
  handlers.get('agent:save')!([{ ...DEFAULT_AGENT, kind: 'openai-compatible' }]);
  const open = vi.fn(async () => JSON.stringify({ opened: 'ペイント', window: 1 }));
  const draw = vi.fn(async () => 'ok: dragged');
  registerTool({ name: 'computer_open', description: '起動', inputSchema: {}, run: open });
  registerTool({ name: 'computer_drag', description: '描く', inputSchema: {}, run: draw });
  const mock = vi.fn().mockResolvedValueOnce(callTool('computer_open', { app: 'ペイント' }))
    .mockResolvedValueOnce(callTool('computer_drag', { window: 1, start: { x: 100, y: 100 }, end: { x: 800, y: 800 } }))
    .mockResolvedValueOnce(stream({ content: '線を描きました。' }));
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: 'ペイントで線を描いて', via: 'voice' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '線を描きました。' }));
  expect(open).toHaveBeenCalledOnce();
  expect(draw).toHaveBeenCalledOnce();
  expect(mock).toHaveBeenCalledTimes(3);
});

it('追記の照合が取れた後、モデルが空で返したら黙って終える', async () => {
  handlers.get('agent:save')!([{ ...DEFAULT_AGENT, kind: 'openai-compatible' }]);
  const open = vi.fn(async () => JSON.stringify({ opened: 'メモ帳', window: 1 }));
  const type = vi.fn(async () => 'ok: verified original and appended text match exactly');
  registerTool({ name: 'computer_open', description: '起動', inputSchema: {}, run: open });
  registerTool({ name: 'computer_type', description: '入力', inputSchema: {}, run: type });
  registerTool({ name: 'computer_windows', description: '一覧', inputSchema: {}, run: async () => '[]' });
  const mock = vi.fn().mockResolvedValueOnce(callTool('computer_open', { app: 'notepad' }))
    .mockResolvedValueOnce(callTool('computer_type', { window: 1, n: 2, text: '一文' }))
    .mockResolvedValueOnce(stream());
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: 'メモ帳を開いて一文追記', via: 'voice' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '' }));
  expect(open).toHaveBeenCalledOnce();
  expect(type).toHaveBeenCalledOnce();
  expect(mock).toHaveBeenCalledTimes(3);
  expect(events.some(e => e.type === 'delta')).toBe(false);
});

it('前の回に使った窓と要素・画面写しを次の回に引き継ぐ', async () => {
  handlers.get('agent:save')!([{ ...DEFAULT_AGENT, kind: 'openai-compatible' }]);
  const windows = vi.fn(async () => JSON.stringify([{ window: 1, title: '無題 - ペイント', app: 'mspaint.exe' }]));
  const elements = vi.fn(async () => JSON.stringify([{ n: 2, role: 'button', name: 'ブラシ' }]));
  const shot = vi.fn(async () => 'image');
  registerTool({ name: 'computer_windows', description: '一覧', inputSchema: {}, run: windows });
  registerTool({ name: 'computer_elements', description: '要素', inputSchema: {}, run: elements });
  registerTool({ name: 'computer_screenshot', description: '画面写し', inputSchema: {}, run: shot });
  const mock = vi.fn()
    .mockResolvedValueOnce(callTool('computer_windows'))
    .mockResolvedValueOnce(callTool('computer_elements', { window: 1 }))
    .mockResolvedValueOnce(callTool('computer_screenshot', { window: 1 }))
    .mockResolvedValueOnce(stream())
    .mockResolvedValueOnce(stream({ content: 'ペイントは開いています。' }));
  vi.stubGlobal('fetch', mock);
  const first = sendTurn({ text: 'ペイントの中身を見て', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', turnId: first.turnId, text: '' }));
  events.length = 0;
  const second = sendTurn({ text: 'このペイントで描いて', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', turnId: second.turnId, text: 'ペイントは開いています。' }));
  const messages = JSON.parse(mock.mock.calls[4][1].body).messages;
  const previous = messages.findLast((m: { role: string; content: string }) =>
    m.role === 'assistant' && String(m.content).includes('直前の回の道具の結果'));
  expect(previous).toBeDefined();
  expect(previous.content).toContain('無題 - ペイント');
  expect(previous.content).toContain('最後に使った窓: 1');
  expect(previous.content).toContain('ブラシ');
  expect(previous.content).toContain('画面写し');
  expect(previous.content).not.toContain('stale');
});

it('道具の上限に達したら、できたことと残ったことを一言で言って終える', async () => {
  handlers.get('agent:save')!([{ ...DEFAULT_AGENT, kind: 'openai-compatible' }]);
  const ping = vi.fn(async () => 'ok');
  registerTool({ name: 'computer_wait_until', description: '待つ', inputSchema: {}, run: ping });
  let calls = 0;
  const mock = vi.fn(async (_url: string, opts?: RequestInit) => {
    calls++;
    const body = JSON.parse(String(opts?.body));
    if (calls <= 80) return callTool('computer_wait_until', { window: 1 });
    expect(body.tools).toBeUndefined();
    expect(body.messages.at(-1).content).toContain('computer_wait_until');
    return stream({ content: '線を1本描き、残りは途中です。' });
  });
  vi.stubGlobal('fetch', mock);
  sendTurn({ text: 'ペイントで絵を描いて', via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'end', text: '線を1本描き、残りは途中です。' }));
  expect(calls).toBe(81);
});

it.each(['うん', 'ハハハ', 'はい。'])('相づちや笑い声だけの発話には返事をしない (%s)', async text => {
  const mock = vi.fn();
  vi.stubGlobal('fetch', mock);
  const { turnId } = sendTurn({ text, via: 'text' });
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'end', turnId, text: '' }));
  expect(mock).not.toHaveBeenCalled();
});
