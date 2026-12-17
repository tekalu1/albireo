// 人の手の見張り（pleiad-host.ts）と止めるキー（computer/index.ts）。
// 人がマウスを動かしたらマウスだけ返して作業は続け（yielded）、手が止まったら同じ数え方（again）で借り直す（承認済み 2026-12-17）。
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

import { broadcast } from '../../../src/main/ipc/handle';
import { createComputerHost, NOTICE_SECONDS } from '../../../src/main/computer/pleiad-host';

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
  const host = createComputerHost({ locale: () => 'ja', current: () => turn });
  const input = () => h.bridge.driver.call('t1', 'input', { kind: 'click' });
  const phases = () => vi.mocked(broadcast).mock.calls
    .filter(([c]) => c === 'computer:borrow').map(([, e]: any) => e.phase + (e.again ? '+again' : ''));
  return { host, controller, input, phases };
}

test('借りている間に人が動かしたら、マウスだけ返して止めない。次の入力は手が止まってから数え直して借りる', async () => {
  const { host, input, phases } = start();
  const first = input();
  await vi.advanceTimersByTimeAsync(NOTICE_SECONDS * 1000 + 100);
  await expect(first).resolves.toBe('done');
  expect(phases()).toEqual(['countdown', 'borrowing']);

  h.cursor = { x: 200, y: 10 };
  await vi.advanceTimersByTimeAsync(200);
  expect(phases()).toEqual(['countdown', 'borrowing', 'yielded']);
  expect(h.releaseAll).toHaveBeenCalled();
  // 作業は止めない（Pleiad の Esc の扱い＝止めた印は付けない）
  expect(h.escape).not.toHaveBeenCalled();
  expect(h.lockEscape).not.toHaveBeenCalled();

  // 次の入力。手が動いている間は待ち、止まったら again で数えてから借りる
  const second = input();
  h.cursor = { x: 300, y: 10 };
  await vi.advanceTimersByTimeAsync(60);
  expect(h.driverCall).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(NOTICE_SECONDS * 1000 + 200);
  await expect(second).resolves.toBe('done');
  expect(phases()).toEqual(['countdown', 'borrowing', 'yielded', 'countdown+again', 'borrowing']);
  host.endTurn('t1');
  expect(phases().at(-1)).toBe('returned');
});

test('数えている間に人が動かしても返して数え直す。止めるのは止めたとき（signal）だけ', async () => {
  const { controller, input, phases } = start();
  const task = input().then(() => 'ok', () => 'stopped');
  await vi.advanceTimersByTimeAsync(1000);
  h.cursor = { x: 10, y: 120 };
  await vi.advanceTimersByTimeAsync(200);
  expect(phases()).toEqual(['countdown', 'yielded', 'countdown+again']);
  expect(h.driverCall).not.toHaveBeenCalled();
  controller.abort();
  await expect(task).resolves.toBe('stopped');
  expect(h.driverCall).not.toHaveBeenCalled();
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
