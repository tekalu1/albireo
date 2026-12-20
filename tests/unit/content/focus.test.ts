import type { BrowserWindow } from 'electron';
import { expect, test, vi } from 'vitest';
import { focusTab, previewWindowClass } from '../../../src/main/content/focus';

function makeWindow(platform: NodeJS.Platform, onTop = false, allSpaces = false) {
  class Base {
    showInactive = vi.fn();
    setAlwaysOnTop = vi.fn((value: boolean) => { onTop = value; });
    isVisibleOnAllWorkspaces = () => allSpaces;
    setVisibleOnAllWorkspaces = vi.fn((value: boolean) => { allSpaces = value; });
    isAlwaysOnTop = () => onTop;
    isDestroyed = vi.fn(() => false);
  }
  const Preview = previewWindowClass(Base as unknown as typeof BrowserWindow, platform, vi.fn());
  const win = new Preview();
  expect(win.constructor).toBe(Base);
  return win;
}

test('Windows は最後の描画まで最前面の解除を延ばし、入力先を変えない', () => {
  vi.useFakeTimers();
  try {
    const win = makeWindow('win32');
    win.show();
    win.focus();
    vi.advanceTimersByTime(2000);
    win.restore();
    win.focus();
    vi.advanceTimersByTime(2000);
    expect(win.isAlwaysOnTop()).toBe(true);
    expect(win.showInactive).toHaveBeenCalledTimes(4);
    expect(win.setAlwaysOnTop).toHaveBeenCalledWith(true, 'screen-saver');
    vi.advanceTimersByTime(1000);
    expect(win.isAlwaysOnTop()).toBe(false);
  } finally { vi.useRealTimers(); }
});

test('Windows は元から最前面の窓や閉じた窓の指定を外さない', () => {
  vi.useFakeTimers();
  try {
    const pinned = makeWindow('win32', true);
    pinned.focus();
    const closed = makeWindow('win32');
    closed.focus();
    vi.mocked(closed.isDestroyed).mockReturnValue(true);
    vi.runAllTimers();
    expect(pinned.setAlwaysOnTop).not.toHaveBeenCalled();
    expect(closed.setAlwaysOnTop).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});

test('Mac は入力先を移さず、最後の表示から 3 秒後に全 Space と最前面の指定を戻す', () => {
  vi.useFakeTimers();
  try {
    const win = makeWindow('darwin');
    win.show();
    win.focus();
    vi.advanceTimersByTime(2000);
    win.restore();
    win.focus();
    expect(win.showInactive).toHaveBeenCalledTimes(4);
    expect(win.setAlwaysOnTop).toHaveBeenCalledWith(true, 'floating');
    expect(win.setVisibleOnAllWorkspaces).toHaveBeenCalledWith(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    vi.advanceTimersByTime(2999);
    expect(win.isVisibleOnAllWorkspaces()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(win.setVisibleOnAllWorkspaces).toHaveBeenLastCalledWith(false, { skipTransformProcessType: true });
    expect(win.isAlwaysOnTop()).toBe(false);
  } finally { vi.useRealTimers(); }
});

test('Mac は元から全 Space または最前面だった窓の指定を保つ', () => {
  vi.useFakeTimers();
  try {
    const allSpaces = makeWindow('darwin', false, true);
    const pinned = makeWindow('darwin', true);
    allSpaces.focus();
    pinned.focus();
    expect(pinned.isVisibleOnAllWorkspaces()).toBe(true);
    vi.advanceTimersByTime(3000);
    expect(allSpaces.setVisibleOnAllWorkspaces).not.toHaveBeenCalled();
    expect(allSpaces.isAlwaysOnTop()).toBe(false);
    expect(pinned.setAlwaysOnTop).not.toHaveBeenCalled();
    expect(pinned.isVisibleOnAllWorkspaces()).toBe(false);
  } finally { vi.useRealTimers(); }
});

test('既存のタブを選んで最小化を戻し、タブを増やさず窓を前に出す', () => {
  const win = {
    isFocused: vi.fn(() => true), moveTop: vi.fn(), isDestroyed: () => false, isMinimized: () => true, restore: vi.fn(), show: vi.fn(), focus: vi.fn(),
    webContents: { send: vi.fn() },
  };
  const entry = {
    win: win as unknown as BrowserWindow, shown: true, active: 'a',
    tabs: [{ id: 'a', url: 'one' }, { id: 'b', url: 'two' }],
  };
  expect(focusTab([entry], 'missing')).toBe('missing');
  expect(win.focus).not.toHaveBeenCalled();
  expect(focusTab([entry], 'two')).toBe('focused');
  expect(entry.active).toBe('b');
  expect(entry.tabs).toHaveLength(2);
  expect(win.webContents.send).toHaveBeenCalledWith('pleiad:preview-activate', 'b');
  expect(win.restore).toHaveBeenCalledOnce();
  expect(win.focus).toHaveBeenCalledOnce();
  win.isFocused.mockReturnValue(false);
  expect(focusTab([entry], 'one')).toBe('raised');
  expect(win.moveTop).not.toHaveBeenCalled();
});
