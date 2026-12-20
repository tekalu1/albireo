import type { BrowserWindow } from 'electron';
import { expect, test, vi } from 'vitest';
import { externalForeground, panelFocus } from '../../../src/main/computer/foreground';
import { isPreviewNativeWindow } from '../../../src/main/content/preview-window-registry';

vi.mock('../../../src/main/content/preview-window-registry', () => ({ isPreviewNativeWindow: vi.fn() }));

test('印の見張りは自分の窓を除き、外の同じプロセスの別の窓は同一視する', () => {
  let hwnd = 1;
  let pid = process.pid;
  const api = { foreground: () => hwnd, windowInfo: () => ({ pid, rect: null }) };
  expect(externalForeground(api)).toBeNull();
  pid++;
  const first = externalForeground(api);
  expect(first).not.toBeNull();
  hwnd++;
  expect(externalForeground(api)?.key).toBe(first?.key);
  pid++;
  expect(externalForeground(api)?.key).not.toBe(first?.key);
});

function setup() {
  const info = { pid: process.pid + 1, visible: true, iconic: false, cloaked: false, hung: false };
  const api = {
    foreground: vi.fn(() => 7), windowInfo: () => info,
    processPath: vi.fn(() => 'editor'), setForeground: vi.fn(() => true),
  };
  const focus = panelFocus(api, /browser/);
  let activate!: (state: Buffer, other: Buffer) => void;
  const handle = (id: number) => { const b = Buffer.alloc(8); b.writeUInt32LE(id); return b; };
  focus.watch({
    getNativeWindowHandle: () => handle(7),
    hookWindowMessage: (_, callback) => { activate = callback; },
  } as BrowserWindow);
  const open = () => activate(handle(2), handle(12));
  open();
  return { focus, api, info, open };
}

test('Albireo の窓はパネルを開いたときと操作開始時の両方でプレビューなら前に戻す', () => {
  for (const registered of [[false, true], [true, false], [true, true]]) {
    const { focus, api, info, open } = setup();
    info.pid = process.pid;
    vi.mocked(isPreviewNativeWindow).mockReturnValue(registered[0]);
    open();
    vi.mocked(isPreviewNativeWindow).mockReturnValue(registered[1]);
    focus.start('a');
    expect(api.setForeground).toHaveBeenCalledTimes(registered.every(Boolean) ? 1 : 0);
  }
});

test('パネルを押す直前の窓だけを操作開始時に前に戻す', () => {
  const { focus, api, open } = setup();
  focus.start('a');
  expect(api.setForeground).toHaveBeenCalledWith(12);
  open();
  focus.start('a');
  expect(api.setForeground).toHaveBeenCalledTimes(1);
  focus.start('b');
  expect(api.setForeground).toHaveBeenCalledTimes(2);
});

test('別の窓が前面、元の窓が無効、またはブラウザーなら切り替えない', () => {
  for (const scenario of ['other', 'reused', 'hidden', 'browser']) {
    const { focus, api, info } = setup();
    if (scenario === 'other') api.foreground.mockReturnValue(8);
    if (scenario === 'reused') info.pid++;
    if (scenario === 'hidden') info.iconic = true;
    if (scenario === 'browser') api.processPath.mockReturnValue('browser');
    focus.start('a');
    expect(api.setForeground).not.toHaveBeenCalled();
  }
});
