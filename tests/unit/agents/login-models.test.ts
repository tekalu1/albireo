// 設定の［ログイン］（agent:login）とモデルの一覧（agent:models）。CLI は偽の子プロセスで答える。
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT, type AgentProfile } from '@shared/agent';

const spawn = vi.hoisted(() => vi.fn());
const openExternal = vi.hoisted(() => vi.fn(async () => {}));
const findCli = vi.hoisted(() => vi.fn<(kind: string) => string | undefined>());
vi.mock('node:child_process', async importOriginal => ({ ...await importOriginal<typeof import('node:child_process')>(), spawn }));
vi.mock('electron', () => ({ shell: { openExternal } }));
vi.mock('../../../src/main/store/secrets', () => ({ getSecret: (name: string) => process.env[name] }));
vi.mock('../../../src/main/agents/claude-path', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/main/agents/claude-path')>(), findCli,
}));

const { login, terminalCommand } = await import('../../../src/main/agents/cli-login');
const { agentModels, CLAUDE_ALIASES } = await import('../../../src/main/agents/models');
const { modelIds } = await import('../../../src/main/agents/connections');
const { accountStatus, codexModelIds } = await import('../../../src/main/agents/codex-app');
const { parseAgyModels } = await import('../../../src/main/agents/cli-status');
const { copilotLogin } = await import('../../../src/main/agents/copilot');

afterEach(() => { spawn.mockReset(); findCli.mockReset(); openExternal.mockClear(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

/** 1 行 1 JSON で答える偽の app-server。answer(packet) が返したものを送り返す */
function fakeApp(answer: (packet: { id?: number; method?: string; params?: Record<string, unknown> }, send: (p: object) => void) => void) {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), killed: false,
    kill() { child.killed = true; child.stdout.end(); child.emit('close', null); },
  });
  const sent: { id?: number; method?: string; params?: Record<string, unknown> }[] = [];
  const send = (p: object) => child.stdout.write(JSON.stringify(p) + '\n');
  child.stdin.on('data', chunk => {
    for (const line of chunk.toString().split('\n').filter(Boolean)) {
      const packet = JSON.parse(line);
      sent.push(packet);
      answer(packet, send);
    }
  });
  spawn.mockReturnValueOnce(child);
  return { child, sent };
}

it('Codex のログインは account/login/start の URL を開き、完了の知らせで済む', async () => {
  findCli.mockReturnValue('codex');
  const { sent, child } = fakeApp((p, send) => {
    if (p.method === 'initialize') send({ id: p.id, result: {} });
    if (p.method === 'account/login/start') {
      send({ id: p.id, result: { loginId: 'L1', authUrl: 'https://auth.example/start' } });
      setTimeout(() => send({ method: 'account/login/completed', params: { loginId: 'L1', success: true } }), 10);
    }
  });
  expect(await login({ kind: 'codex' })).toEqual({ ok: true });
  expect(spawn.mock.calls[0][1]).toEqual(['app-server']);
  expect(sent.find(p => p.method === 'account/login/start')?.params).toEqual({ type: 'chatgpt' });
  expect(openExternal).toHaveBeenCalledWith('https://auth.example/start');
  expect(child.killed).toBe(true);
});

it('待っているログインは cancel でやめ、Codex の待ち受けを閉じる。重ねた［ログイン］は同じ待ちを返す', async () => {
  findCli.mockReturnValue('codex');
  const { sent } = fakeApp((p, send) => {
    if (p.method === 'initialize') send({ id: p.id, result: {} });
    if (p.method === 'account/login/start') send({ id: p.id, result: { loginId: 'L2', authUrl: 'https://auth.example/start' } });
    if (p.method === 'account/login/cancel') send({ id: p.id, result: {} });
  });
  const first = login({ kind: 'codex' });
  expect(login({ kind: 'codex' })).toBe(first);
  await vi.waitFor(() => expect(openExternal).toHaveBeenCalled());
  expect(await login({ kind: 'codex', cancel: true })).toEqual({ ok: false, error: 'cancelled' });
  expect(await first).toEqual({ ok: false, error: 'cancelled' });
  expect(sent.find(p => p.method === 'account/login/cancel')?.params).toEqual({ loginId: 'L2' });
});

it('入っていない CLI は notInstalled、Pleiad Agent は unsupported', async () => {
  findCli.mockReturnValue(undefined);
  expect(await login({ kind: 'devin' })).toEqual({ ok: false, error: 'notInstalled' });
  expect(await login({ kind: 'openai-compatible' })).toEqual({ ok: false, error: 'unsupported' });
  expect(spawn).not.toHaveBeenCalled();
});

it('Claude Code のログインは claude auth login が 0 で終われば済む', async () => {
  findCli.mockReturnValue('claude');
  const child = Object.assign(new EventEmitter(), { kill: vi.fn() });
  spawn.mockReturnValueOnce(child);
  const result = login({ kind: 'claude-code' });
  await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
  expect(spawn.mock.calls[0][1]).toEqual(['auth', 'login']);
  child.emit('close', 0);
  expect(await result).toEqual({ ok: true });
});

it('CLI のログインが通ったら、その種類のエージェントに付いた失敗の印を消す（次の依頼からまた候補に戻る）', async () => {
  const { noteFailure, recentFailure } = await import('../../../src/main/agents/connections');
  const { AgentError } = await import('../../../src/main/agents/turn');
  const profile: AgentProfile = { ...DEFAULT_AGENT, id: 'cc', kind: 'claude-code', secretRef: undefined, baseUrl: undefined, model: '' };
  noteFailure(profile, new AgentError('key'));
  expect(recentFailure(profile)).toBeDefined();
  findCli.mockReturnValue('claude');
  const child = Object.assign(new EventEmitter(), { kill: vi.fn() });
  spawn.mockReturnValueOnce(child);
  const result = login({ kind: 'claude-code' });
  await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
  child.emit('close', 0);
  expect(await result).toEqual({ ok: true });
  expect(recentFailure(profile)).toBeUndefined();
});

it('端末で開くコマンドは、空白のあるパスでも崩れないように囲む', () => {
  expect(terminalCommand('C:\\Program Files\\devin\\devin.exe', ['auth', 'login'], 'win32')!.args.at(-1))
    .toBe('"start "Albireo" cmd.exe /k ""C:\\Program Files\\devin\\devin.exe" auth login""');
  expect(terminalCommand('/opt/my tools/grok', ['login'], 'darwin')!.args[1])
    .toBe('tell application "Terminal" to do script "\'/opt/my tools/grok\' \'login\'"');
  expect(terminalCommand('grok', ['login'], 'aix')).toBeNull();
});

it('Copilot のログインは環境変数のトークンがあっても session/new が通るかで見る（拒否されたトークンをログイン済みにしない）', async () => {
  findCli.mockReturnValue('copilot');
  vi.stubEnv('COPILOT_GITHUB_TOKEN', 'rejected-token');
  fakeApp((p, send) => {
    if (p.method === 'initialize') send({ id: p.id, result: {} });
    if (p.method === 'session/new') send({ id: p.id, error: { code: -32000, message: 'Authentication required' } });
  });
  expect(await copilotLogin('copilot', 1000)).toEqual({ loggedIn: false, account: null });
  expect(spawn).toHaveBeenCalledTimes(1);
  // トークンは使い捨ての置き場にも環境変数として渡る（CLI がそのまま使う）
  expect(spawn.mock.calls[0][2].env.COPILOT_GITHUB_TOKEN).toBe('rejected-token');
  fakeApp((p, send) => {
    if (p.method === 'initialize') send({ id: p.id, result: {} });
    if (p.method === 'session/new') send({ id: p.id, result: { sessionId: 's1' } });
  });
  expect(await copilotLogin('copilot', 1000)).toEqual({ loggedIn: true, account: null });
  expect(spawn).toHaveBeenCalledTimes(2);
});

it('Copilot のログインは使い捨ての COPILOT_HOME で session/new が通るかを見る。config.json だけを写して、使い捨ての場所は消す', async () => {
  findCli.mockReturnValue('copilot');
  const source = mkdtempSync(join(tmpdir(), 'albireo-copilot-src-'));
  writeFileSync(join(source, 'config.json'), '{"auth":1}');
  vi.stubEnv('COPILOT_HOME', source);
  let home = '', copied = false;
  const { child } = fakeApp((p, send) => {
    if (p.method === 'initialize') {
      home = spawn.mock.calls[0][2].env.COPILOT_HOME;
      copied = existsSync(join(home, 'config.json'));
      send({ id: p.id, result: {} });
    }
    if (p.method === 'session/new') send({ id: p.id, result: { sessionId: 's1' } });
  });
  expect(await copilotLogin('copilot', 1000)).toEqual({ loggedIn: true, account: null });
  expect(spawn.mock.calls[0][1]).toEqual(['--acp', '--stdio', '--no-auto-update']);
  expect(home).not.toBe(source);          // 本物の置き場ではなく使い捨ての場所で起こす
  expect(copied).toBe(true);              // ログインの config.json だけを写す
  expect(existsSync(home)).toBe(false);   // 使い捨ての場所は消す（本物の置き場には何も書かない）
  expect(child.killed).toBe(true);
  rmSync(source, { recursive: true, force: true });
});

it('Copilot の未ログインは session/new の Authentication required で分かる（確かめられないのとは分ける）', async () => {
  findCli.mockReturnValue('copilot');
  fakeApp((p, send) => {
    if (p.method === 'initialize') send({ id: p.id, result: {} });
    if (p.method === 'session/new') send({ id: p.id, error: { code: -32000, message: 'Authentication required' } });
  });
  expect(await copilotLogin('copilot', 1000)).toEqual({ loggedIn: false, account: null });
});

it('Pleiad Agent のモデルの一覧は接続先の /models を全部（絞らずに）新しい順で返し、Anthropic は Anthropic の形の認証で読む', async () => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-only');
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ data: [
    { id: 'claude-old', created_at: '2024-01-01T00:00:00Z' },
    { id: 'claude-new', created_at: '2026-01-01T00:00:00Z' },
    { id: 'claude-gone', created_at: '2026-02-01T00:00:00Z', shutdown_date: '2026-03-01' },
    { id: 'claude-new', created_at: '2026-01-01T00:00:00Z' },
  ] }));
  vi.stubGlobal('fetch', fetchMock);
  const agent: AgentProfile = { ...DEFAULT_AGENT, id: 'an', secretRef: 'ANTHROPIC_API_KEY', baseUrl: undefined, model: '' };
  expect(await agentModels({ agent })).toEqual({ models: ['claude-new', 'claude-old'] });
  expect(fetchMock.mock.calls[0][0]).toBe('https://api.anthropic.com/v1/models?limit=1000');
  expect(fetchMock.mock.calls[0][1].headers).toEqual({ 'x-api-key': 'test-only', 'anthropic-version': '2023-06-01' });
});

it('保存前の鍵（value）で一覧を読む。失敗・時間切れ・鍵なしは null で、投げない', async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ data: [{ id: 'b' }, { id: 'a' }, { id: 'a10' }, { id: 'a9' }] }))
    .mockResolvedValueOnce(new Response('', { status: 401 })).mockRejectedValueOnce(new Error('offline'));
  vi.stubGlobal('fetch', fetchMock);
  const agent: AgentProfile = { ...DEFAULT_AGENT, id: 'or', secretRef: 'OPENROUTER_API_KEY', baseUrl: undefined };
  expect(await agentModels({ agent, value: 'typed-key' })).toEqual({ models: ['a', 'a9', 'a10', 'b'] });
  expect(fetchMock.mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/models');
  expect(fetchMock.mock.calls[0][1].headers).toEqual({ Authorization: 'Bearer typed-key' });
  expect(await agentModels({ agent, value: 'typed-key' })).toEqual({ models: null });
  expect(await agentModels({ agent, value: 'typed-key' })).toEqual({ models: null });
  vi.stubEnv('OPENROUTER_API_KEY', '');
  expect(await agentModels({ agent })).toEqual({ models: null });
});

it('Claude Code は別名、Codex は model/list（隠すものを外し、cursor を追う）、一覧の無いエージェントは null', async () => {
  const base: AgentProfile = { ...DEFAULT_AGENT, secretRef: undefined, baseUrl: undefined, model: '' };
  expect(await agentModels({ agent: { ...base, kind: 'claude-code' } })).toEqual({ models: [...CLAUDE_ALIASES] });
  expect(await agentModels({ agent: { ...base, kind: 'devin' } })).toEqual({ models: null });
  findCli.mockReturnValue('codex');
  fakeApp((p, send) => {
    if (p.method === 'initialize') send({ id: p.id, result: {} });
    if (p.method === 'model/list') {
      send({ id: p.id, result: p.params?.cursor
        ? { data: [{ id: 'gpt-mini' }], nextCursor: null }
        : { data: [{ id: 'gpt-big', isDefault: true }, { id: 'old', hidden: true }], nextCursor: 'c2' } });
    }
  });
  expect(await agentModels({ agent: { ...base, kind: 'codex' } })).toEqual({ models: ['gpt-big', 'gpt-mini'] });
  findCli.mockReturnValue(undefined);
  expect(await agentModels({ agent: { ...base, kind: 'codex' } })).toEqual({ models: null });
});

it('Copilot のモデルの一覧は session/new の configOptions から（入れ子のグループも平らにして、重ねた分は 1 つ）。読むためだけのセッションは残さない', async () => {
  findCli.mockReturnValue('copilot');
  const home = mkdtempSync(join(tmpdir(), 'albireo-copilot-models-'));
  vi.stubEnv('COPILOT_HOME', home);
  const leftover = join(home, 'session-state', 's1');
  mkdirSync(leftover, { recursive: true });
  fakeApp((p, send) => {
    if (p.method === 'initialize') send({ id: p.id, result: {} });
    if (p.method === 'session/new') send({ id: p.id, result: { sessionId: 's1', configOptions: [
      { id: 'model', category: 'model', options: [{ options: [{ value: 'gpt-6.2-sol' }, { value: 'claude-sonnet-5.5' }] }, { value: 'gpt-6.2-sol' }] },
    ] } });
  });
  const base: AgentProfile = { ...DEFAULT_AGENT, secretRef: undefined, baseUrl: undefined, model: '' };
  expect(await agentModels({ agent: { ...base, kind: 'copilot' } })).toEqual({ models: ['gpt-6.2-sol', 'claude-sonnet-5.5'] });
  expect(existsSync(leftover)).toBe(false);
  rmSync(home, { recursive: true, force: true });
  // 入っていない・session/new が断る（未ログインなど）は null
  findCli.mockReturnValue(undefined);
  expect(await agentModels({ agent: { ...base, kind: 'copilot' } })).toEqual({ models: null });
  findCli.mockReturnValue('copilot');
  fakeApp((p, send) => {
    if (p.method === 'initialize') send({ id: p.id, result: {} });
    if (p.method === 'session/new') send({ id: p.id, error: { code: -32000, message: 'Authentication required' } });
  });
  expect(await agentModels({ agent: { ...base, kind: 'copilot' } })).toEqual({ models: null });
});

it('一覧と状態の読み方（/models の data・model/list・agy models・account/read）', () => {
  expect(modelIds([{ id: 'x', created: 1 }, null, { nope: 1 }, { id: 'y', created: 2 }])).toEqual(['y', 'x']);
  expect(modelIds('broken')).toEqual([]);
  expect(codexModelIds([{ id: 'a' }, { id: 'a' }, { id: 'h', hidden: true }, null])).toEqual(['a']);
  expect(parseAgyModels('Fetching models...\ngemini-3-flash\tGemini 3 Flash\r\nclaude-sonnet-4-6  Claude Sonnet\n\nnot an id!\n'))
    .toEqual(['gemini-3-flash', 'claude-sonnet-4-6']);
  expect(accountStatus({ account: null })).toEqual({ loggedIn: false });
  expect(accountStatus({ account: { type: 'chatgpt', email: 'user@example.com' } })).toEqual({ loggedIn: true, account: 'user@example.com' });
  expect(accountStatus({ account: { type: 'apiKey' } })).toEqual({ loggedIn: true, account: 'apiKey' });
});
