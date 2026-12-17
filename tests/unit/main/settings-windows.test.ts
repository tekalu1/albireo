import { afterEach, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  wins: [] as FakeWindow[],
  dock: { show: vi.fn(async () => {}), hide: vi.fn() },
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
}

vi.mock('electron', () => ({
  app: { dock: fake.dock },
  BrowserWindow: FakeWindow,
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
}));
vi.mock('../../../src/main/windows/pages', () => ({ loadPage: vi.fn(async () => {}), secureWebPreferences: () => ({}) }));
vi.mock('../../../src/main/windows/main-window', () => ({
  getMainWindow: () => null,
  TOP_LEVEL: 'screen-saver',
  getPanelBounds: () => ({ x: 1500, y: 500, width: 380, height: 520 }),
}));

const { ensurePageWindow, closePageWindow } = await import('../../../src/main/settings/windows');

const original = Object.getOwnPropertyDescriptor(process, 'platform')!;
const setPlatform = (value: NodeJS.Platform) => Object.defineProperty(process, 'platform', { value, configurable: true });
afterEach(() => {
  for (const win of fake.wins) win.close();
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
