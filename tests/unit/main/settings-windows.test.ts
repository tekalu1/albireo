import { afterEach, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  dir: { x: 'left', y: 'up' } as { x: 'left' | 'right'; y: 'up' | 'down' },
  panel: { x: 1500, y: 500, width: 380, height: 520 },
  wins: [] as FakeWindow[],
  dock: { show: vi.fn(async () => {}), hide: vi.fn() },
  loadPageWithRetry: vi.fn(async (..._args: unknown[]) => {}),
}));

class FakeWindow {
  closed = false;
  listeners = new Map<string, (() => void)[]>();
  webContents = { setBackgroundThrottling: vi.fn() };
  constructor(_opts: unknown) { fake.wins.push(this); }
  on(name: string, fn: () => void) { this.listeners.set(name, [...(this.listeners.get(name) ?? []), fn]); }
  once(name: string, fn: () => void) { this.on(name, fn); }
  show() {}
  focus() {}
  setAlwaysOnTop() {}
  isDestroyed() { return this.closed; }
  close() {
    if (this.closed) return;
    this.closed = true;
    for (const fn of this.listeners.get('closed') ?? []) fn();
  }
  destroy() { this.close(); }
}

vi.mock('electron', () => ({
  app: { dock: fake.dock },
  BrowserWindow: FakeWindow,
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
}));
vi.mock('../../../src/main/windows/pages', () => ({ loadPageWithRetry: (...args: unknown[]) => fake.loadPageWithRetry(...args), secureWebPreferences: () => ({}) }));
vi.mock('../../../src/main/windows/main-window', () => ({
  getMainWindow: () => null,
  TOP_LEVEL: 'screen-saver',
  getPanelBounds: () => fake.panel,
  getMainWorkArea: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
  getOpenDir: () => fake.dir,
  onPlaceChange: () => () => {},
  setSheetProbe: vi.fn(),
}));

const { ensurePageWindow, closePageWindow, sheetBounds } = await import('../../../src/main/settings/windows');

const original = Object.getOwnPropertyDescriptor(process, 'platform')!;
const setPlatform = (value: NodeJS.Platform) => Object.defineProperty(process, 'platform', { value, configurable: true });
afterEach(() => {
  for (const win of fake.wins) win.close();
  fake.wins.length = 0;
  fake.loadPageWithRetry.mockReset();
  fake.loadPageWithRetry.mockResolvedValue(undefined);
  Object.defineProperty(process, 'platform', original);
  vi.clearAllMocks();
});

it('Mac ではオンボーディングの窓が開いている間だけ Dock を出し、閉じたら隠す', () => {
  setPlatform('darwin');
  ensurePageWindow('onboarding');
  expect(fake.dock.show).toHaveBeenCalledTimes(1);
  expect(fake.dock.hide).not.toHaveBeenCalled();
  closePageWindow('onboarding');
  expect(fake.dock.hide).toHaveBeenCalledTimes(1);
});

it('Mac でも設定の窓では Dock を出さず、閉じても触らない', () => {
  setPlatform('darwin');
  ensurePageWindow('settings');
  expect(fake.dock.show).not.toHaveBeenCalled();
  closePageWindow('settings');
  expect(fake.dock.hide).not.toHaveBeenCalled();
});

it('Windows ではオンボーディングの窓でも Dock を触らない', () => {
  setPlatform('win32');
  ensurePageWindow('onboarding');
  closePageWindow('onboarding');
  expect(fake.dock.show).not.toHaveBeenCalled();
  expect(fake.dock.hide).not.toHaveBeenCalled();
});

it('設定の板は開いた画面の開く向きの側に並べ、付け根の辺をそろえて作業領域に収める（承認済み 2026-12-18）', () => {
  fake.dir = { x: 'left', y: 'up' };
  fake.panel = { x: 1500, y: 500, width: 380, height: 520 };
  const a = sheetBounds();
  const pad = 24, gap = 12; // 窓の影の余白・パネルとの隙間（見える板の端で測る）
  expect(a.x + a.width - pad).toBe(1500 - gap); // パネルの左
  expect(a.y + a.height).toBeGreaterThanOrEqual(1020 - 1); // 下の辺をそろえる
  expect(a.y).toBeGreaterThanOrEqual(0);
  fake.dir = { x: 'right', y: 'down' };
  fake.panel = { x: 32, y: 24, width: 380, height: 520 };
  const b = sheetBounds();
  expect(b.x + pad).toBe(412 + gap); // パネルの右
  expect(b.y).toBeLessThanOrEqual(24); // 上の辺をそろえる
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(1920);
  expect(b.y + b.height).toBeLessThanOrEqual(1080);
  fake.dir = { x: 'left', y: 'up' };
  fake.panel = { x: 1500, y: 500, width: 380, height: 520 };
});

it('画面を読めなかった窓は閉じて一覧から外し、次に開くときは作り直す', async () => {
  fake.loadPageWithRetry.mockRejectedValueOnce(new Error('load failed'));
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const first = ensurePageWindow('settings');
  await Promise.resolve();
  await Promise.resolve();
  expect(first.isDestroyed()).toBe(true);
  const second = ensurePageWindow('settings');
  expect(second).not.toBe(first);
  expect(fake.wins).toHaveLength(2);
  error.mockRestore();
});
