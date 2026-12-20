// 人の手の見張り（pleiad-host.ts）と止めるキー（computer/index.ts）。
// 数えずにすぐ借り（borrowing）、人がマウスを動かしたらマウスだけ返して作業は続け（yielded）、手が止まったら借り直す（again。承認済み 2026-12-17 の 02）。
// 止めるキーは Pleiad の computer-overlay の Esc と同じく、作業の間だけ握り、ほかのアプリが持っていたら見張らない。
import { afterEach, expect, test, vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */
const h = vi.hoisted(() => ({
  cursor: { x: 0, y: 0 } as { x: number; y: number },
  bridge: null as any,
  driverCall: null as any,
  releaseAll: null as any,
  escape: null as any,
  lockEscape: null as any,
  register: null as any,
  unregister: null as any,
}));

vi.mock('electron', () => ({
  app: { getPath: () => '', getAppPath: () => '', once: () => {} },
  BrowserWindow: class {}, nativeImage: {}, screen: {},
  globalShortcut: { register: (...a: unknown[]) => h.register(...a), unregister: (...a: unknown[]) => h.unregister(...a) },
}));
vi.mock('../../../src/main/ipc/handle', () => ({ broadcast: vi.fn(), handle: vi.fn() }));
vi.mock('../../../src/main/store/secrets', () => ({ getSecret: () => null }));
vi.mock('../../../src/main/computer/platform/darwin', () => ({ macBackend: () => { throw new Error('no'); } }));
vi.mock('../../../src/pleiad/desktop/computer/win32.cjs', () => ({ loadWin32: () => ({ cursor: () => ({ ...h.cursor }) }) }));
vi.mock('../../../src/pleiad/desktop/computer/service.cjs', () => ({
  attachComputerService: () => ({ releaseAll: h.releaseAll, escape: h.escape }),
}));
vi.mock('../../../src/pleiad/desktop/computer-overlay.cjs', () => ({ attachComputerOverlay: () => ({ suspendEscape: () => () => {} }) }));
vi.mock('../../../src/pleiad/core/computer-use/driver.mjs', () => ({
  ComputerError: class extends Error {},
  parentPortComputer: () => ({ call: (...a: unknown[]) => h.driverCall(...a), onEscape() {}, onReady() {}, arm() {}, stop() {}, turnEnded() {} }),
}));
vi.mock('../../../src/pleiad/core/computer-use/lock.mjs', () => ({
  createComputerLock: () => ({ escape: (...a: unknown[]) => h.lockEscape(...a), endTurn: () => true, stopAll() {} }),
}));
vi.mock('../../../src/pleiad/core/computer-use/shots.mjs', () => ({ createShots: () => ({}) }));
vi.mock('../../../src/pleiad/core/computer-bridge.mjs', () => ({
  createComputerBridge: (o: any) => { h.bridge = o; return {}; }, computerInstructions: () => '',
}));

import { SHOT_LIMITS } from '../../../src/pleiad/core/computer-use/coords.mjs';
import { broadcast } from '../../../src/main/ipc/handle';
import { createComputerHost, HAND_STILL_SECONDS } from '../../../src/main/computer/pleiad-host';

afterEach(() => { vi.useRealTimers(); vi.mocked(broadcast).mockClear(); });

function start() {
  vi.useFakeTimers();
  h.cursor = { x: 10, y: 10 };
  h.driverCall = vi.fn(async () => 'done');
  h.releaseAll = vi.fn();
  h.escape = vi.fn();
  h.lockEscape = vi.fn();
  const controller = new AbortController();
  const turn = { turnId: 't1', sessionId: 's', title: 'x', signal: controller.signal };
  const host = createComputerHost({ current: () => turn });
  const input = () => h.bridge.driver.call('t1', 'input', { kind: 'click' });
  const phases = () => vi.mocked(broadcast).mock.calls
    .filter(([c]) => c === 'computer:borrow').map(([, e]: any) => e.phase + (e.again ? '+again' : ''));
  return { host, controller, input, phases };
}

test('印のための画像は全画面の撮影だけを使い、ターンが終われば座標だけを残す', async () => {
  const { host } = start();
  const full = { width: 800, height: 500, scale: 0.5, origin: { x: 0, y: 0 }, jpeg: new Uint8Array([1, 2]) };
  h.driverCall.mockResolvedValueOnce(full).mockResolvedValueOnce({ ...full, jpeg: new Uint8Array([3]) });
  await h.bridge.driver.call('t1', 'screenshot', SHOT_LIMITS);
  await h.bridge.driver.call('t1', 'screenshot', { ...SHOT_LIMITS, region: { x: 20, y: 30, width: 40, height: 50 } });
  expect(host.lastShot()).toMatchObject(full);
  host.endTurn('t1');
  expect(host.lastShot()).not.toHaveProperty('jpeg');
  expect(host.lastShot()?.scale).toBe(full.scale);
});

test('送り直しは押したままのキーとボタンを離し、移動中の押下も取り消す', async () => {
  const { controller, host } = start();
  const { createInput } = await import('../../../src/pleiad/desktop/computer/input.cjs');
  const win32 = { mapVirtualKey: () => 0, sendInput: (events: unknown[]) => ({ sent: events.length }) };
  const input = (createInput as any)({ win32, virtualBounds: () => ({ x: 0, y: 0, width: 100, height: 100 }) });
  const action = new AbortController();
  h.escape.mockImplementation(() => { action.abort(); input.releaseAll(); });
  await input.perform({ type: 'keyDown', combo: 'Enter' }, action.signal);
  await input.perform({ type: 'down' }, action.signal);
  expect(input.pressed().buttons).toEqual(['left']);
  expect(input.pressed().keys).toHaveLength(1);
  const moving = input.perform({ type: 'down', x: 1, y: 1 }, action.signal);
  controller.abort({ redirect: true });
  host.endTurn('t1');
  expect(input.pressed()).toEqual({ keys: [], buttons: [] });
  const stopped = expect(moving).rejects.toMatchObject({ code: 'stopped' });
  await vi.runAllTimersAsync();
  await stopped;
  expect(input.pressed()).toEqual({ keys: [], buttons: [] });
});

test('数えずにすぐ借りる。借りている間に人が動かしたら、マウスだけ返して止めない。次の入力は手が止まってから借り直す', async () => {
  const { host, input, phases } = start();
  const first = input();
  await vi.advanceTimersByTimeAsync(0);
  await expect(first).resolves.toBe('done');
  expect(phases()).toEqual(['borrowing']);

  h.cursor = { x: 200, y: 10 };
  await vi.advanceTimersByTimeAsync(200);
  expect(phases()).toEqual(['borrowing', 'yielded']);
  expect(h.releaseAll).toHaveBeenCalled();
  // 作業は止めない（Pleiad の Esc の扱い＝止めた印は付けない）
  expect(h.escape).not.toHaveBeenCalled();
  expect(h.lockEscape).not.toHaveBeenCalled();

  // 返している間の入力は待つ。手が動き続ける間は借りない
  const second = input();
  for (let i = 0; i < 4; i++) {
    h.cursor = { x: 300 + i * 50, y: 10 };
    await vi.advanceTimersByTimeAsync(HAND_STILL_SECONDS * 1000 / 2);
  }
  expect(h.driverCall).toHaveBeenCalledTimes(1);
  expect(phases()).toEqual(['borrowing', 'yielded']);
  // 手が HAND_STILL_SECONDS 止まったら借り直す
  await vi.advanceTimersByTimeAsync(HAND_STILL_SECONDS * 1000 + 200);
  await expect(second).resolves.toBe('done');
  expect(phases()).toEqual(['borrowing', 'yielded', 'borrowing+again']);
  host.endTurn('t1');
  expect(phases().at(-1)).toBe('returned');
});

test('返している間に止めたら、借り直さずに止まる（signal）', async () => {
  const { controller, input, phases } = start();
  await input();
  h.cursor = { x: 10, y: 120 };
  await vi.advanceTimersByTimeAsync(200);
  const task = input().then(() => 'ok', () => 'stopped');
  await vi.advanceTimersByTimeAsync(1000);
  controller.abort();
  await expect(task).resolves.toBe('stopped');
  expect(h.driverCall).toHaveBeenCalledTimes(1);
  expect(phases()).toEqual(['borrowing', 'yielded']);
});

test('止めるキーは作業の間だけ握る。ほかのアプリが持っていたら見張らず、次の作業でもう一度握りに行く', async () => {
  vi.resetModules();
  vi.doMock('../../../src/main/computer/pleiad-host', () => ({ AGENT: {}, computerInstructions: () => '', createBrowserBridge: () => ({}), createComputerHost: () => ({}) }));
  vi.doMock('../../../src/main/store/settings', () => ({ loadSettings: () => ({ lang: 'ja' }) }));
  vi.doMock('../../../src/main/app-ipc', () => ({ getAppState: () => ({}), setAppState: () => {} }));
  vi.doMock('../../../src/main/stop-all', () => ({ registerStopHandler: () => {}, stopAll: () => {} }));
  const computer = await import('../../../src/main/computer');
  const timers = vi.spyOn(globalThis, 'setInterval');
  h.register = vi.fn(() => false);
  h.unregister = vi.fn();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await computer.beginComputerTurn('a', new AbortController().signal);
  expect(h.register).toHaveBeenCalledWith('Control+Alt+Escape', expect.any(Function));
  expect(timers).not.toHaveBeenCalled();
  computer.endComputerTurn('a');
  expect(h.unregister).not.toHaveBeenCalled();

  h.register = vi.fn(() => true);
  await computer.beginComputerTurn('b', new AbortController().signal);
  expect(h.register).toHaveBeenCalledTimes(1);
  computer.endComputerTurn('b');
  expect(h.unregister).toHaveBeenCalledWith('Control+Alt+Escape');
  timers.mockRestore();
});

test('長いシェルの実行中（ownWork）でも、人がマウスを動かしたらその場で返す', async () => {
  const { host, input, phases } = start();
  await input();
  await vi.advanceTimersByTimeAsync(0);
  expect(phases()).toEqual(['borrowing']);
  let release!: () => void;
  const work = host.ownWork(() => new Promise<void>((resolve) => { release = resolve; }));
  h.cursor = { x: 200, y: 10 };
  await vi.advanceTimersByTimeAsync(200);
  expect(phases()).toEqual(['borrowing', 'yielded']);
  expect(h.releaseAll).toHaveBeenCalled();
  release();
  await work;
});
