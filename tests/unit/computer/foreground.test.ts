import type { BrowserWindow } from 'electron';
import { expect, test, vi } from 'vitest';
import { panelFocus } from '../../../src/main/computer/foreground';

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
