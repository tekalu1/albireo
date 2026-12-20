// 決定モデルの画面の状態（src/renderer/fast.js）：保存は順番に並べ、状態の読み込みに失敗しても知らせの購読は登録する
import { beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  invoke: vi.fn(),
  on: vi.fn(),
}));
(globalThis as any).window = { albireo: api };
const { loadFast, saveFast } = await import('../../../src/renderer/fast.js');

const listeners = new Map<string, (payload: any) => void>();
beforeEach(() => {
  api.invoke.mockReset();
  api.on.mockReset();
  api.on.mockImplementation((channel: string, cb: (payload: any) => void) => {
    listeners.set(channel, cb);
    return () => listeners.delete(channel);
  });
  listeners.clear();
});

it('保存中の二度目の保存も黙って捨てず、順番に保存する', async () => {
  let release!: () => void;
  const first = new Promise<void>((resolve) => { release = resolve; });
  api.invoke.mockImplementationOnce(async () => { await first; return {}; }).mockImplementationOnce(async () => ({}));
  const one = saveFast({ on: true, way: 'or' });
  const two = saveFast({ on: false, way: 'local' });
  await Promise.resolve();
  expect(api.invoke).toHaveBeenCalledTimes(1);
  expect(api.invoke).toHaveBeenLastCalledWith('settings:set', { fast: { enabled: true, way: 'openrouter' } });
  release();
  await expect(Promise.all([one, two])).resolves.toEqual([true, true]);
  expect(api.invoke.mock.calls).toEqual([
    ['settings:set', { fast: { enabled: true, way: 'openrouter' } }],
    ['settings:set', { fast: { enabled: false, way: 'local' } }],
  ]);
});

it('先の保存が失敗しても、次の保存は実行する', async () => {
  api.invoke.mockRejectedValueOnce(new Error('disk')).mockResolvedValueOnce({});
  await expect(Promise.all([saveFast({ on: true, way: 'or' }), saveFast({ on: true, way: 'local' })])).resolves.toEqual([false, true]);
  expect(api.invoke).toHaveBeenCalledTimes(2);
});

it('状態の読み込みに失敗しても、鍵の停止とダウンロードの進みの購読は登録する', async () => {
  api.invoke.mockRejectedValue(new Error('offline'));
  const fast: any = { dl: { st: 'none', got: 0, need: 0 } };
  const sync = vi.fn(), issue = vi.fn();
  expect(await loadFast(fast, { enabled: true, way: 'openrouter' }, sync, issue)).toBeUndefined();
  expect(api.on).toHaveBeenCalledWith('fast:openRouterIssue', issue);
  expect(api.on).toHaveBeenCalledWith('onboarding:progress', expect.any(Function));
  listeners.get('fast:openRouterIssue')!('billing');
  expect(issue).toHaveBeenCalledWith('billing');
  listeners.get('onboarding:progress')!({ id: 'fast', done: false, received: 5, total: 10 });
  expect(fast.dl).toMatchObject({ st: 'run', got: 5 });
  expect(sync).toHaveBeenCalled();
});

it('状態が取れたときは accelerator とダウンロードの状態を入れて総量を返す', async () => {
  api.invoke.mockImplementation(async (channel: string) => channel === 'fast:state'
    ? { memoryEnough: true, accelerator: 'metal', hasKey: true, issue: null, download: { state: 'ok', received: 10, missing: 0, total: 42 } }
    : {});
  const fast: any = { dl: { st: 'none', got: 0, need: 0 } };
  const sync = vi.fn(), issue = vi.fn();
  expect(await loadFast(fast, { enabled: true, way: 'local' }, sync, issue)).toBe(42);
  expect(fast).toMatchObject({ on: true, way: 'local', accelerator: 'metal', mem: true, dl: { st: 'ok', got: 10, need: 0 } });
  expect(issue).toHaveBeenCalledWith(null);
});
