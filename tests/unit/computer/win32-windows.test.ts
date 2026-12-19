import type { BrowserWindow } from 'electron';
import { expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({
  infos: new Map<number, Record<string, unknown>>(),
  foreground: 0,
  owners: new Map<number, number>(),
  popups: new Map<number, number>(),
  activate: vi.fn((hwnd: number) => false),
}));

vi.mock('../../../src/main/computer/platform/win32/win32.cjs', () => ({
  createWin32: () => ({
    topLevelWindows: () => [...h.infos.keys()],
    windowInfo: (hwnd: number) => h.infos.get(hwnd),
    processPath: (pid: number) => pid === process.pid ? 'C:/Apps/Albireo.exe' : 'C:/Windows/System32/notepad.exe',
    foreground: () => h.foreground,
    rootOf: (hwnd: number) => hwnd,
    ownerOf: (hwnd: number) => h.owners.get(hwnd) ?? 0,
    lastActivePopup: (hwnd: number) => h.popups.get(hwnd) ?? hwnd,
    activate: h.activate,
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

test('Windows の窓の前面化と照合は hwnd の窓単位で行う', async () => {
  h.infos = new Map([[701, info(3000, 'メモ帳')]]);
  h.foreground = 0;
  const win = { hwnd: 701, pid: 3000, title: 'メモ帳' };
  await expect(windowsDesktop.isForegroundWindow?.(win)).resolves.toBe(false);
  h.activate.mockImplementation((hwnd: number) => {
    if (hwnd === 701) h.foreground = 701;
    return hwnd === 701;
  });
  await expect(windowsDesktop.activateWindow?.(win, new AbortController().signal)).resolves.toBe(true);
  expect(h.activate).toHaveBeenCalledWith(701);
  await expect(windowsDesktop.isForegroundWindow?.(win)).resolves.toBe(true);
  h.activate.mockImplementation(() => false);
  h.foreground = 0;
});

test('Windows では対象の窓が持つダイアログが前面なら、その窓を実際の受け手として返す', async () => {
  h.infos = new Map([
    [701, info(3000, 'メモ帳')],
    [702, info(3000, '名前を付けて保存')],
  ]);
  h.owners = new Map([[702, 701]]);
  h.foreground = 702;
  const win = { hwnd: 701, pid: 3000, title: 'メモ帳' };
  await expect(windowsDesktop.keyboardReceiver?.(win)).resolves.toMatchObject({ hwnd: 702, pid: 3000, title: '名前を付けて保存' });
  await expect(windowsDesktop.isForegroundWindow?.(win)).resolves.toBe(true);
  h.owners = new Map([[702, 999]]);
  await expect(windowsDesktop.keyboardReceiver?.(win)).resolves.toBeNull();
  h.owners = new Map();
  h.foreground = 0;
});

test('Windows で別アプリが前面のときは、対象の窓の有効なポップアップを前面に出す', async () => {
  h.infos = new Map([
    [701, info(3000, 'メモ帳')],
    [702, info(3000, '名前を付けて保存')],
  ]);
  h.owners = new Map([[702, 701]]);
  h.popups = new Map([[701, 702]]);
  h.foreground = 0;
  h.activate.mockClear();
  h.activate.mockImplementation((hwnd: number) => {
    if (hwnd === 702) h.foreground = 702;
    return true;
  });
  const win = { hwnd: 701, pid: 3000, title: 'メモ帳' };
  await expect(windowsDesktop.activateWindow?.(win, new AbortController().signal)).resolves.toBe(true);
  expect(h.activate).toHaveBeenCalledWith(702);
  h.activate.mockImplementation(() => false);
  h.owners = new Map();
  h.popups = new Map();
  h.foreground = 0;
});
