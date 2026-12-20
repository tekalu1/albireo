import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { decide, plugLocalDecisionRuntime, testFastOpenRouterKey } from '../../../src/main/fast/decision';
import { loadSettings, resetSettingsCache, saveSettings } from '../../../src/main/store/settings';
import { cancelFastDownload, startFastDownload } from '../../../src/main/fast/downloads';
import { FAST_BYTES, FAST_MODEL } from '../../../src/main/fast/model';
import type { DownloadProgress } from '../../../src/shared/onboarding';

vi.mock('../../../src/main/fast/model', async importOriginal => {
  const real = await importOriginal<typeof import('../../../src/main/fast/model')>();
  return { ...real, FAST_MODEL: { ...real.FAST_MODEL, files: real.FAST_MODEL.files.slice(0, 1) } };
});

vi.mock('../../../src/main/fast/runtime', () => ({ installRuntime: vi.fn() }));
const env = vi.hoisted(() => ({ path: '', free: Infinity, key: false, mem: Infinity, send: vi.fn() }));
vi.mock('node:fs/promises', async importOriginal => ({
  ...await importOriginal<typeof import('node:fs/promises')>(), statfs: async () => ({ bavail: env.free, bsize: 1 }),
}));
vi.mock('electron', () => ({ app: { getPath: () => env.path } }));
vi.mock('../../../src/main/ipc/handle', () => ({ broadcast: env.send }));
vi.mock('../../../src/main/store/secrets', () => ({
  hasSecret: () => env.key, getSecret: () => env.key ? 'fixture' : undefined,
}));
vi.mock('node:os', async importOriginal => ({
  ...await importOriginal<typeof import('node:os')>(), totalmem: () => env.mem,
}));

function setup() {
  env.path = mkdtempSync(join(tmpdir(), 'fast-'));
  env.free = Infinity;
  env.key = false;
  env.mem = Infinity;
  resetSettingsCache();
}
afterEach(() => {
  plugLocalDecisionRuntime(undefined);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rmSync(env.path, { recursive: true, force: true });
});

it('OpenRouter のキーがあっても、保存が無ければ OFF のままにし、明示した ON・OFF を守る', async () => {
  setup();
  expect(loadSettings().fast).toEqual({ enabled: false });
  env.key = true;
  resetSettingsCache();
  expect(loadSettings().fast).toEqual({ enabled: false });
  const fetchImpl = vi.fn();
  expect(await decide({ model: '', questions: {}, state: [] }, { fetchImpl })).toMatchObject({ reason: 'off' });
  expect(fetchImpl).not.toHaveBeenCalled();
  saveSettings({ fast: { enabled: true, way: 'openrouter' } });
  resetSettingsCache();
  expect(loadSettings().fast).toEqual({ enabled: true, way: 'openrouter' });
  saveSettings({ fast: { enabled: false } });
  resetSettingsCache();
  expect(loadSettings().fast).toMatchObject({ enabled: false });
});

it('キー確認は一度だけ。実際の判断で認証・残高不足と復旧を通知する', async () => {
  setup();
  env.key = true;
  saveSettings({ fast: { enabled: true, way: 'openrouter' } });
  const ok = () => Response.json({ answers: { done: { type: 'noul', noul: 1 } } });
  const request = vi.fn(async () => ok());
  expect(await testFastOpenRouterKey('fixture', request)).toMatchObject({ ok: true });
  expect(request).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledWith(expect.stringMatching(/decisions$/), expect.anything());
  for (const [status, issue] of [[401, 'key'], [402, 'payment'], [200, null]] as const) {
    request.mockResolvedValueOnce(status === 200 ? ok() : new Response('', { status }));
    await decide({ model: '', state: [], questions: {} }, { fetchImpl: request });
    expect(env.send).toHaveBeenLastCalledWith('fast:openRouterIssue', issue);
  }
});

it('手元を選んだら未準備でも外に送らず、登録後は手元に渡す', async () => {
  setup();
  saveSettings({ fast: { enabled: true, way: 'local' } });
  const fetchImpl = vi.fn(), payload = { model: '', state: [], questions: {} };
  expect(await decide(payload, { fetchImpl })).toMatchObject({ reason: 'unavailable' });
  const local = vi.fn().mockResolvedValue({ ok: true, json: {}, ms: 1 });
  plugLocalDecisionRuntime({ decide: local });
  await decide(payload, { fetchImpl });
  expect(local).toHaveBeenCalledWith(payload, expect.any(AbortSignal));
  expect(fetchImpl).not.toHaveBeenCalled();
});

it('ダウンロードを止めると途中のファイルから再開し、照合して完了する', async () => {
  setup();
  const file = FAST_MODEL.files[0];
  const original = { ...file };
  Object.assign(file, { bytes: 4, sha256: createHash('sha256').update('abcd').digest('hex'), url: 'https://example.org/model' });
  const request = vi.fn().mockResolvedValueOnce(new Response(new ReadableStream({
    start(c) { c.enqueue(Buffer.from('ab')); c.enqueue(Buffer.from('cd')); c.close(); },
  }))).mockResolvedValueOnce(new Response('cd', { status: 206, headers: { 'content-range': 'bytes 2-3/4' } }));
  vi.stubGlobal('fetch', request);
  const events: DownloadProgress[] = [];
  try {
    await startFastDownload('fast', p => {
      events.push(p);
      if (p.received === 2) cancelFastDownload();
    });
    expect(events.at(-1)?.error).toBe('fast.download.stop');
    await startFastDownload('fast', p => events.push(p));
    expect(request.mock.calls[1][1].headers.Range).toBe('bytes=2-');
    expect(events.at(-1)?.done).toBe(true);
  } finally { Object.assign(file, original); }
});

it('空き容量の不足分を通信前に通知する', async () => {
  setup();
  env.free = FAST_BYTES - 100;
  const request = vi.fn(), events: DownloadProgress[] = [];
  vi.stubGlobal('fetch', request);
  await startFastDownload('fast', p => events.push(p));
  expect(request).not.toHaveBeenCalled();
  expect(events.at(-1)).toMatchObject({ error: 'fast.download.space', missing: 100 });
});

it.each(['space', 'checksum', 'network'])('取得開始後の失敗を区別する %s', async kind => {
  setup();
  const file = FAST_MODEL.files[0], original = { ...file };
  Object.assign(file, { bytes: 4, sha256: 'invalid', url: 'https://example.org/model' });
  const events: DownloadProgress[] = [];
  vi.stubGlobal('fetch', async () => {
    if (kind === 'space') {
      env.free = FAST_BYTES - 50;
      throw Object.assign(new Error(), { code: 'ENOSPC' });
    }
    return new Response('abcd', { status: kind === 'checksum' ? 200 : 500 });
  });
  try {
    await startFastDownload('fast', p => events.push(p));
    expect(events.at(-1)?.error).toBe('fast.download.' + kind);
    if (kind === 'space') expect(events.at(-1)?.missing).toBe(50);
  } finally { Object.assign(file, original); }
});

it('メモリ不足は通信の失敗と区別し、通信を始めない', async () => {
  setup();
  env.mem = 0;
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  const events: DownloadProgress[] = [];
  await startFastDownload('fast', p => events.push(p));
  expect(events.at(-1)?.error).toBe('fast.download.memory');
  expect(request).not.toHaveBeenCalled();
});

it('判断専用の週の使用量は取得が終わる前に振り分けへ進む', async () => {
  setup();
  env.key = true;
  saveSettings({ fast: { enabled: true, way: 'openrouter' } });
  const { refreshRouterUsageWithin } = await import('../../../src/main/agents/connections');
  const { DEFAULT_AGENT } = await import('../../../src/shared/agent');
  const request = vi.fn(() => new Promise<Response>(() => {}));
  vi.stubGlobal('fetch', request);
  vi.useFakeTimers();
  try {
    const done = vi.fn();
    void refreshRouterUsageWithin([DEFAULT_AGENT]).then(done);
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledOnce();
    expect(done).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});

it('画面の判断で時間切れ・通信失敗・長すぎる応答を区別する', async () => {
  setup();
  env.key = true;
  saveSettings({ fast: { enabled: true, way: 'openrouter' } });
  const { screenDecider } = await import('../../../src/main/computer/screen-decision');
  const { DECISION_RESPONSE_CHARS } = await import('../../../src/shared/execution-limits');
  const request = vi.fn()
    .mockRejectedValueOnce(new DOMException('', 'TimeoutError'))
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(new Response(new ReadableStream({ start(c) { c.error(new DOMException('', 'AbortError')); } })))
    .mockResolvedValueOnce(new Response(' '.repeat(DECISION_RESPONSE_CHARS) + '{}'));
  vi.stubGlobal('fetch', request);
  for (const code of ['timeout', 'network', 'timeout']) {
    expect(await screenDecider.ask({ jpeg: new Uint8Array(), until: 'ready' })).toEqual({ ok: false, code });
  }
  expect(await decide({ model: '', state: [], questions: {} })).toMatchObject({ reason: 'bad_response' });
});

it.each([false, true])('キーがあっても無効時と手元の準備前は三つの用途で送信しない（有効=%s）', async enabled => {
  setup();
  env.key = true;
  saveSettings({ fast: { enabled, way: enabled ? 'local' : 'openrouter' } });
  const { judgeVoiceEnd } = await import('../../../src/main/voice/end-decision');
  const { judgeTask } = await import('../../../src/main/agents/routing');
  const { screenDecider } = await import('../../../src/main/computer/screen-decision');
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  const signal = new AbortController().signal;
  expect(await judgeVoiceEnd('完了', decide, signal)).toBe(false);
  expect(await judgeTask('確認', decide, signal)).toEqual({ level: 1, computer: false, screen: false });
  expect(await screenDecider.route()).toEqual({ via: null });
  expect(await screenDecider.ask({ jpeg: new Uint8Array(), until: 'ready', signal })).toMatchObject({ ok: false });
  expect(request).not.toHaveBeenCalled();
});
