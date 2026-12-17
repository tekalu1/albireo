import { afterEach, expect, it, vi } from 'vitest';

vi.useFakeTimers(); // 本体がポインターを見る間隔（setTimeout）を進めない

const fake = vi.hoisted(() => ({
  wins: [] as FakeWindow[],
  focus: vi.fn(),
}));

class FakeWindow {
  calls: Record<string, unknown[][]> = {};
  webContents = { send: vi.fn() };
  constructor(_opts: unknown) { fake.wins.push(this); }
  private call(name: string, ...args: unknown[]) { (this.calls[name] ??= []).push(args); }
  setAlwaysOnTop(...args: unknown[]) { this.call('setAlwaysOnTop', ...args); }
  setVisibleOnAllWorkspaces(...args: unknown[]) { this.call('setVisibleOnAllWorkspaces', ...args); }
  setIgnoreMouseEvents(...args: unknown[]) { this.call('setIgnoreMouseEvents', ...args); }
  once(...args: unknown[]) { this.call('once', ...args); }
  on(...args: unknown[]) { this.call('on', ...args); }
  isDestroyed() { return false; }
  isVisible() { return true; }
  setBounds(...args: unknown[]) { this.call('setBounds', ...args); }
  getBounds() { return { x: 0, y: 0, width: 464, height: 680 }; }
  focus(...args: unknown[]) { this.call('focus', ...args); }
  blur(...args: unknown[]) { this.call('blur', ...args); }
  isFocused() { return false; }
  showInactive(...args: unknown[]) { this.call('showInactive', ...args); }
}

vi.mock('electron', () => ({
  app: { focus: fake.focus },
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }), on: vi.fn(), getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
  BrowserWindow: FakeWindow,
}));
vi.mock('../../../src/main/windows/pages', () => ({ loadPage: vi.fn(async () => {}), secureWebPreferences: () => ({}) }));

const { createMainWindow, setMainMode } = await import('../../../src/main/windows/main-window');

const original = Object.getOwnPropertyDescriptor(process, 'platform')!;
const setPlatform = (value: NodeJS.Platform) => Object.defineProperty(process, 'platform', { value, configurable: true });
afterEach(() => { Object.defineProperty(process, 'platform', original); vi.clearAllMocks(); });

it('Mac では全画面の Space の上に出し、Dock を隠していてもパネルを開くとアプリを前面にする', () => {
  setPlatform('darwin');
  const win = createMainWindow() as unknown as FakeWindow;
  expect(win.calls.setAlwaysOnTop[0]).toEqual([true, 'screen-saver']);
  expect(win.calls.setVisibleOnAllWorkspaces).toEqual([[true, { visibleOnFullScreen: true }]]);
  setMainMode('panel');
  expect(fake.focus).toHaveBeenCalledWith({ steal: true });
  expect(win.calls.focus).toHaveLength(1);
});

it('Windows では全画面の Space もアプリの前面化もしない。最前面はタスクバーより前の段', () => {
  setPlatform('win32');
  const win = createMainWindow() as unknown as FakeWindow;
  // 'floating' は Electron が Windows でタスクバーの後ろに置く段で、ほかのアプリの後ろに回る
  expect(win.calls.setAlwaysOnTop).toEqual([[true, 'screen-saver']]);
  expect(win.calls.setVisibleOnAllWorkspaces).toBeUndefined();
  setMainMode('panel');
  expect(fake.focus).not.toHaveBeenCalled();
  expect(win.calls.focus).toHaveLength(1);
});
