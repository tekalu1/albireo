// Albireo 自身の見えている UI の四角（self-surfaces.ts）。メインの窓の部品に、見えているほかの窓（設定・ノート・プレビュー）を足す。
// クリックを通す窓（光の枠・AI のカーソル）と、隠れた・最小化した・壊れた窓は含めない。
import { expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({ wins: [] as unknown[], main: {} as unknown }));
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => h.wins } }));
vi.mock('../../../src/main/windows/main-window', () => ({
  getMainWindow: () => h.main,
  getMainSurfaces: async () => [{ name: 'panel', x: 1400, y: 300, width: 464, height: 680 }],
}));

import { createSelfGuard } from '../../../src/main/computer/self-guard';
import { makeClickThrough } from '../../../src/main/windows/mouse';
import { selfSurfaces } from '../../../src/main/computer/self-surfaces';
import { trackPreviewWindowTrust } from '../../../src/main/content/preview-window-registry';

const win = (bounds: { x: number; y: number; width: number; height: number }, o: { visible?: boolean; minimized?: boolean; focusable?: boolean; opacity?: number; destroyed?: boolean; url?: string } = {}) => ({
  id: 5,
  webContents: { getURL: () => o.url ?? 'http://localhost/settings.html?private' },
  getNativeWindowHandle: () => Buffer.from([5, 0, 0, 0]),
  once: vi.fn(),
  setIgnoreMouseEvents: vi.fn(),
  getOpacity: () => o.opacity ?? 1,
  getBounds: () => bounds,
  isVisible: () => o.visible ?? true,
  isMinimized: () => o.minimized ?? false,
  isFocusable: () => o.focusable ?? true,
  isDestroyed: () => o.destroyed ?? false,
});

test('見えている普通の窓だけを足し、クリックを通す窓・隠れた窓は足さない', async () => {
  const main = win({ x: 1000, y: 0, width: 920, height: 1032 });
  h.main = main;
  const settings = { x: 200, y: 100, width: 560, height: 720 };
  const overlay = win({ x: 0, y: 0, width: 2560, height: 1600 });
  makeClickThrough(overlay as unknown as Electron.BrowserWindow);
  expect(overlay.setIgnoreMouseEvents).toHaveBeenCalledWith(true);
  h.wins = [
    main, // メインの窓は部品の四角で見る（窓全体は透明な所を含むので足さない）
    win(settings, { focusable: false }),
    overlay, // 光の枠・AI のカーソル
    win(settings, { opacity: 0 }),
    win({ x: 5, y: 5, width: 100, height: 100 }, { visible: false }),
    win({ x: 6, y: 6, width: 100, height: 100 }, { minimized: true }),
    win({ x: 7, y: 7, width: 100, height: 100 }, { destroyed: true }),
  ];
  expect(await selfSurfaces()).toEqual([{ name: 'panel', x: 1400, y: 300, width: 464, height: 680 }, { ...settings, name: 'settings#5' }]);
});

test('プレビューとして登録した窓は操作できるので断る四角に入れず、設定などの窓は入れる', async () => {
  const settings = { x: 200, y: 100, width: 560, height: 720 };
  const previewBounds = { x: 900, y: 80, width: 700, height: 620 };
  const preview = win(previewBounds, { url: 'http://localhost/preview-window.html' });
  const trust = trackPreviewWindowTrust({ register: (_window: Electron.BrowserWindow, _data: { kind?: string }) => ({}) });
  trust.register(preview as unknown as Electron.BrowserWindow, { kind: 'preview' });
  h.main = win({ x: 1000, y: 0, width: 920, height: 1032 });
  h.wins = [preview, win(settings)];
  expect(await selfSurfaces()).toEqual([{ name: 'panel', x: 1400, y: 300, width: 464, height: 680 }, { ...settings, name: 'settings#5' }]);
  const guard = createSelfGuard({
    surfaces: () => selfSurfaces(), onBlocked: vi.fn(), toDip: p => p,
    cursor: async () => null, foregroundIsSelf: async () => false,
  });
  await expect(guard.check('input', { actions: [{ type: 'click', x: 1000, y: 200 }] })).resolves.toBeUndefined();
});

test('マウスを通す全面の窓と他のアプリの後ろの窓は通し、見えている部品と本体の窓は断って記録する', async () => {
  const overlay = win({ x: 0, y: 0, width: 1707, height: 1067 });
  makeClickThrough(overlay as unknown as Electron.BrowserWindow);
  const bounds = { x: 260, y: 0, width: 880, height: 680 };
  h.wins = [overlay, win(bounds)];
  const native = { windowAt: vi.fn(() => 9), rootOf: (id: number) => id };
  const onBlocked = vi.fn();
  const guard = createSelfGuard({
    surfaces: () => selfSurfaces(native), onBlocked,
    toDip: ({ x, y }) => ({ x: x / 1.5, y: y / 1.5 }),
    cursor: async () => null, foregroundIsSelf: async () => false,
  });
  const click = (x: number, y: number) => guard.check('input', { actions: [{ type: 'click', x, y }] });
  await click(15, 15);
  expect(native.windowAt).not.toHaveBeenCalled();
  await click(900, 120);
  expect(native.windowAt).toHaveBeenCalledWith(900, 120);
  expect(onBlocked).not.toHaveBeenCalled();
  native.windowAt.mockReturnValue(5);
  await expect(click(900, 120)).rejects.toThrow(/Albireo/);
  expect(onBlocked).toHaveBeenCalledWith({ op: 'input', name: 'settings#5', boundsDip: bounds,
    pointPx: { x: 900, y: 120 }, pointDip: { x: 600, y: 80 } });
  native.windowAt.mockReturnValue(9);
  await expect(click(2250, 600)).rejects.toThrow(/Albireo/);
  expect(onBlocked).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'panel' }));
});
