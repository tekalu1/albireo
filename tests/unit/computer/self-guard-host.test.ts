// pleiad-host.ts の包み（guarded.call）が、Albireo 自身を操作しないようにしている形。
// foreground の問い合わせは断らない（wait_until が画面を送ってよいかを見るためだけに呼ぶ）。断るのは input（座標・キーボード）と appAt。
import { afterEach, expect, test, vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */
const h = vi.hoisted(() => ({
  bridge: null as any,
  driverCall: null as any,
  surfaces: [] as { x: number; y: number; width: number; height: number }[],
  foreground: { app: { name: 'Paint', self: false } } as any,
  cursor: { x: 0, y: 0 },
  previewFocus: false,
}));

vi.mock('electron', () => ({
  app: { getPath: () => '', getAppPath: () => '', once: () => {} },
  BrowserWindow: class {}, nativeImage: {},
  screen: { screenToDipPoint: (p: { x: number; y: number }) => ({ x: p.x / 2, y: p.y / 2 }) }, // 拡大率 200%
  globalShortcut: {},
}));
vi.mock('../../../src/main/ipc/handle', () => ({ broadcast: vi.fn(), handle: vi.fn() }));
vi.mock('../../../src/main/store/secrets', () => ({ getSecret: () => null }));
vi.mock('../../../src/main/computer/platform/darwin', () => ({ macBackend: () => { throw new Error('no'); } }));
vi.mock('../../../src/main/computer/self-surfaces', () => ({ selfSurfaces: () => h.surfaces }));
vi.mock('../../../src/main/content/preview-window-registry', () => ({ previewWindowFocused: () => h.previewFocus }));
vi.mock('../../../src/pleiad/desktop/computer/win32.cjs', () => ({ loadWin32: () => ({ cursor: () => ({ ...h.cursor }) }) }));
vi.mock('../../../src/pleiad/desktop/computer/service.cjs', () => ({ attachComputerService: () => ({ releaseAll() {}, escape() {} }) }));
vi.mock('../../../src/pleiad/desktop/computer-overlay.cjs', () => ({ attachComputerOverlay: () => ({ suspendEscape: () => () => {} }) }));
vi.mock('../../../src/pleiad/core/computer-use/driver.mjs', () => ({
  ComputerError: class extends Error { constructor(public code: string, message: string) { super(message); } },
  parentPortComputer: () => ({ call: (...a: unknown[]) => h.driverCall(...a), onEscape() {}, onReady() {}, arm() {}, stop() {}, turnEnded() {} }),
}));
vi.mock('../../../src/pleiad/core/computer-use/lock.mjs', () => ({ createComputerLock: () => ({ escape() {}, endTurn: () => true, stopAll() {} }) }));
vi.mock('../../../src/pleiad/core/computer-use/shots.mjs', () => ({ createShots: () => ({}) }));
vi.mock('../../../src/pleiad/core/computer-bridge.mjs', () => ({
  createComputerBridge: (o: any) => { h.bridge = o; return {}; }, computerInstructions: () => '',
}));

import { broadcast } from '../../../src/main/ipc/handle';
import { createComputerHost, HAND_STILL_SECONDS } from '../../../src/main/computer/pleiad-host';

const platform = process.platform;
afterEach(() => { vi.useRealTimers(); Object.defineProperty(process, 'platform', { value: platform }); });

function start() {
  vi.useFakeTimers(); // 人の手の見張りの setInterval を進めない
  h.surfaces = [{ x: 700, y: 150, width: 232, height: 340 }]; // DIP。画素では (1400, 300) から 464×680
  h.foreground = { app: { name: 'Paint', self: false } };
  h.previewFocus = false;
  h.driverCall = vi.fn(async (_owner: string, op: string) => {
    if (op === 'foreground') return h.foreground;
    if (op === 'cursor') return { ...h.cursor };
    return { ok: op };
  });
  const turn = { turnId: 't1', sessionId: 's', title: 'x', signal: new AbortController().signal };
  createComputerHost({ current: () => turn });
  const call = (op: string, args: unknown) => h.bridge.driver.call('t1', op, args);
  const sent = () => h.driverCall.mock.calls.map((c: unknown[]) => c[1]);
  return { call, sent };
}

test('パネルの上の点（物理画素から DIP に直して比べる）は、appAt も input も下へ送らず断る', async () => {
  const { call, sent } = start();
  await expect(call('appAt', { x: 1500, y: 500 })).rejects.toThrowError(/Albireo 自身の窓/);
  await expect(call('input', { actions: [{ type: 'click', x: 1500, y: 500 }] })).rejects.toThrowError(/Albireo 自身の窓/);
  expect(sent()).toEqual([]);
  await expect(call('appAt', { x: 900, y: 500 })).resolves.toEqual({ ok: 'appAt' });
  await expect(call('input', { actions: [{ type: 'click', x: 900, y: 500 }] })).resolves.toEqual({ ok: 'input' });
});

test('foreground の問い合わせは、前面が Albireo 自身でもそのまま返す（wait_until が落ちない）', async () => {
  const { call } = start();
  h.foreground = { app: { name: 'Albireo', self: true } };
  await expect(call('foreground', {})).resolves.toEqual(h.foreground);
});

test('前面が Albireo 自身のときは、キー入力・文字入力を断る。座標の動作は通る', async () => {
  const { call, sent } = start();
  h.foreground = { app: { name: 'Albireo', self: true } };
  await expect(call('input', { actions: [{ type: 'text', text: 'あ' }] })).rejects.toThrowError(/前面の窓が Albireo の星・設定など/);
  await expect(call('input', { actions: [{ type: 'key', combo: 'Enter' }] })).rejects.toThrowError(/前面の窓が Albireo の星・設定など/);
  expect(sent().filter((op: string) => op === 'input')).toEqual([]);
  await expect(call('input', { actions: [{ type: 'click', x: 900, y: 500 }] })).resolves.toEqual({ ok: 'input' });
  // ほかのアプリが前面なら入力できる
  h.foreground = { app: { name: 'Paint', self: false } };
  await expect(call('input', { actions: [{ type: 'text', text: 'あ' }] })).resolves.toEqual({ ok: 'input' });
});

test('前面がプレビューの窓なら、Albireo のアプリでもキー入力・文字入力を通す', async () => {
  const { call } = start();
  h.foreground = { app: { name: 'Albireo', self: true } };
  h.previewFocus = true;
  await expect(call('input', { actions: [{ type: 'text', text: 'あ' }] })).resolves.toEqual({ ok: 'input' });
  await expect(call('input', { actions: [{ type: 'key', combo: 'Enter' }] })).resolves.toEqual({ ok: 'input' });
});

test('座標の無い click は、いまのカーソルがパネルの上なら断る', async () => {
  const { call } = start();
  h.cursor = { x: 1500, y: 500 };
  await expect(call('input', { actions: [{ type: 'click' }] })).rejects.toThrowError(/Albireo 自身の窓/);
  h.cursor = { x: 900, y: 500 };
  await expect(call('input', { actions: [{ type: 'click' }] })).resolves.toEqual({ ok: 'input' });
});

test('Mac では座標を変換しない（point）。Windows 以外でも同じ判定で断る', async () => {
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  const { call } = start();
  h.surfaces = [{ x: 1400, y: 300, width: 464, height: 680 }]; // point
  await expect(call('input', { actions: [{ type: 'click', x: 1500, y: 500 }] })).rejects.toThrowError(/Albireo 自身の窓/);
  await expect(call('input', { actions: [{ type: 'click', x: 900, y: 500 }] })).resolves.toEqual({ ok: 'input' });
});

test('経由点が Albireo の上ならまとめた照会も断る', async () => {
  const { call, sent } = start();
  await expect(call('appAt', { points: [{ x: 0, y: 0 }, { x: 1500, y: 500 }] })).rejects.toThrow(/Albireo/);
  expect(sent()).toEqual([]);
});

test('描画途中に人へ返すと、手が止まってから借り直す', async () => {
  const { call, sent } = start();
  const yieldedAt = { x: 8, y: 0 };
  h.driverCall.mockResolvedValueOnce({ yieldedAt });
  await expect(call('input', { actions: [{ type: 'drag' }] })).resolves.toEqual({ yieldedAt });
  expect(broadcast).toHaveBeenLastCalledWith('computer:borrow', { phase: 'yielded' });
  const next = call('input', { actions: [{ type: 'move', x: 0, y: 0 }] });
  const wait = HAND_STILL_SECONDS * 1000;
  await vi.advanceTimersByTimeAsync(wait / 2);
  h.cursor.x += 20;
  await vi.advanceTimersByTimeAsync(wait / 2);
  expect(sent()).toEqual(['input']);
  await vi.advanceTimersByTimeAsync(wait);
  await expect(next).resolves.toEqual({ ok: 'input' });
  expect(broadcast).toHaveBeenLastCalledWith('computer:borrow', { phase: 'borrowing', again: true });
});
