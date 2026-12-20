import { afterEach, expect, it, vi } from 'vitest';

vi.useFakeTimers(); // 本体がポインターを見る間隔（setTimeout）を進めない

const fake = vi.hoisted(() => ({
  wins: [] as FakeWindow[],
  focus: vi.fn(),
}));

class FakeWindow {
  static getFocusedWindow() { return null; }
  calls: Record<string, unknown[][]> = {};
  handlers: Record<string, (() => void)[]> = {};
  webContents = { send: vi.fn(), isLoading: () => false, once: vi.fn(), on: vi.fn() };
  destroyed = false;
  constructor(_opts: unknown) { fake.wins.push(this); }
  private call(name: string, ...args: unknown[]) { (this.calls[name] ??= []).push(args); }
  setAlwaysOnTop(...args: unknown[]) { this.call('setAlwaysOnTop', ...args); }
  setVisibleOnAllWorkspaces(...args: unknown[]) { this.call('setVisibleOnAllWorkspaces', ...args); }
  setIgnoreMouseEvents(...args: unknown[]) { this.call('setIgnoreMouseEvents', ...args); }
  once(ev: string, fn: () => void) { (this.handlers[ev] ??= []).push(fn); }
  on(ev: string, fn: () => void) { (this.handlers[ev] ??= []).push(fn); }
  emit(ev: string) { for (const fn of this.handlers[ev] ?? []) fn(); }
  destroy() { this.destroyed = true; this.emit('closed'); }
  isDestroyed() { return this.destroyed; }
  isVisible() { return true; }
  setBounds(...args: unknown[]) { this.call('setBounds', ...args); }
  getBounds() { return { x: 0, y: 0, width: 464, height: 680 }; }
  focus(...args: unknown[]) { this.call('focus', ...args); }
  blur(...args: unknown[]) { this.call('blur', ...args); }
  isFocused() { return false; }
  showInactive(...args: unknown[]) { this.call('showInactive', ...args); }
}

vi.mock('electron', () => ({
  app: { focus: fake.focus, on: vi.fn() },
  screen: {
    getPrimaryDisplay: () => ({ id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getAllDisplays: () => [{ id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 } }],
    on: vi.fn(),
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  },
  BrowserWindow: FakeWindow,
}));
vi.mock('../../../src/main/store/settings', () => ({ loadSettings: () => ({}), saveSettings: vi.fn() }));
vi.mock('../../../src/main/windows/pages', () => ({ loadPageWithRetry: vi.fn(async () => {}), secureWebPreferences: () => ({}) }));

const { createMainWindow, setMainMode, setAgentState, resetMainPlace } = await import('../../../src/main/windows/main-window');

const original = Object.getOwnPropertyDescriptor(process, 'platform')!;
const setPlatform = (value: NodeJS.Platform) => Object.defineProperty(process, 'platform', { value, configurable: true });
afterEach(() => {
  for (const w of fake.wins) w.emit('closed');
  fake.wins.length = 0;
  Object.defineProperty(process, 'platform', original);
  vi.clearAllMocks();
  setMainMode('orb');
  resetMainPlace();
});

it('Mac では全画面の Space の上に出せる形で作り（Dock を隠す）、パネルを開くとアプリを前面にする', () => {
  setPlatform('darwin');
  const win = createMainWindow() as unknown as FakeWindow;
  expect(win.calls.setAlwaysOnTop[0]).toEqual([true, 'screen-saver']);
  expect(win.calls.setVisibleOnAllWorkspaces[0]).toEqual([true, { visibleOnFullScreen: true }]);
  setMainMode('compose');
  expect(fake.focus).toHaveBeenCalledWith({ steal: true });
  expect(win.calls.focus).toHaveLength(1);
});

it('Windows では全画面の Space もアプリの前面化もしない。最前面はタスクバーより前の段', () => {
  setPlatform('win32');
  const win = createMainWindow() as unknown as FakeWindow;
  // 'floating' は Electron が Windows でタスクバーの後ろに置く段で、ほかのアプリの後ろに回る
  expect(win.calls.setAlwaysOnTop).toEqual([[true, 'screen-saver']]);
  expect(win.calls.setVisibleOnAllWorkspaces).toBeUndefined();
  setMainMode('compose');
  expect(fake.focus).not.toHaveBeenCalled();
  expect(win.calls.focus).toHaveLength(1);
});

it('Mac の全画面のアプリの上には、考える・話す・聞く・操作するの間だけ出す（待機では出さない。Dock は触らない）', () => {
  setPlatform('darwin');
  const win = createMainWindow() as unknown as FakeWindow;
  const opts = () => win.calls.setVisibleOnAllWorkspaces.slice(1).map((c) => c[1]);
  expect(opts()).toEqual([{ visibleOnFullScreen: false, skipTransformProcessType: true }]);
  setAgentState('thinking');
  setAgentState('speaking'); // 出したままなら呼び直さない
  setAgentState('on');
  expect(opts()).toEqual([
    { visibleOnFullScreen: false, skipTransformProcessType: true },
    { visibleOnFullScreen: true, skipTransformProcessType: true },
    { visibleOnFullScreen: false, skipTransformProcessType: true },
  ]);
});
