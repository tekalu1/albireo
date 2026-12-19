import type { BrowserWindow } from 'electron';
import { expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({
  infos: new Map<number, Record<string, unknown>>(),
}));

vi.mock('../../../src/main/computer/platform/win32/win32.cjs', () => ({
  createWin32: () => ({
    topLevelWindows: () => [...h.infos.keys()],
    windowInfo: (hwnd: number) => h.infos.get(hwnd),
    processPath: (pid: number) => pid === process.pid ? 'C:/Apps/Albireo.exe' : 'C:/Windows/System32/notepad.exe',
  }),
}));

import { validWindow, windowsDesktop } from '../../../src/main/computer/platform/win32';
import { trackPreviewWindowTrust } from '../../../src/main/content/preview-window-registry';

function info(pid: number, title: string, className = 'Chrome_WidgetWin_1') {
  return { pid, title, className, visible: true, iconic: false, cloaked: false, hung: false, rect: { left: 10, top: 20, right: 410, bottom: 320 } };
}

function markPreview(id: number) {
  const win = { getMediaSourceId: () => `window:${id}:0`, once: vi.fn(), isDestroyed: () => false, isFocused: () => false };
  trackPreviewWindowTrust({ register: (_window: BrowserWindow, _data: { kind?: string }) => ({}) }).register(win as never, { kind: 'preview' });
}

test('computer_windows は自分の窓のうちプレビューだけを入れ、設定などは外す', () => {
  markPreview(501);
  h.infos = new Map([
    [501, info(process.pid, 'Albireo preview')],
    [502, info(process.pid, 'Albireo settings')],
    [601, info(3000, 'メモ帳')],
  ]);
  expect(windowsDesktop.windows()).toEqual([
    { hwnd: 501, pid: process.pid, title: 'Albireo preview', rect: { left: 10, top: 20, right: 410, bottom: 320 }, app: 'Albireo.exe' },
    { hwnd: 601, pid: 3000, title: 'メモ帳', rect: { left: 10, top: 20, right: 410, bottom: 320 }, app: 'notepad.exe' },
  ]);
});

test('プレビューの窓は要素の対象として有効で、設定などの自分の窓は変わらず断る', () => {
  markPreview(511);
  h.infos = new Map([
    [511, info(process.pid, 'Albireo preview')],
    [512, info(process.pid, 'Albireo settings')],
  ]);
  expect(() => validWindow({ hwnd: 511, pid: process.pid, title: 'Albireo preview' })).not.toThrow();
  expect(() => validWindow({ hwnd: 512, pid: process.pid, title: 'Albireo settings' })).toThrow('computer.windowChanged');
});
