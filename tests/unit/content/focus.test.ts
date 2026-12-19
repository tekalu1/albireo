import type { BrowserWindow } from 'electron';
import { expect, test, vi } from 'vitest';
import { focusTab } from '../../../src/main/content/focus';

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
  expect(win.moveTop).toHaveBeenCalledOnce();
});
