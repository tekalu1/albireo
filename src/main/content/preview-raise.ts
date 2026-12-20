import { app, type BrowserWindow } from 'electron';
import { foregroundBundle } from '../computer';
import { win32 } from '../computer/platform/win32';
import { logCrash } from '../crash-log';

// 入力先と重なり順は別。題・文書の中身・プロセスのパスは記録しない。
function windowsOrder(hwnd: number) {
  const api = win32();
  const foreground = api.foreground();
  const order = api.topLevelWindows();
  const rank = order.indexOf(hwnd);
  const frontRank = order.indexOf(foreground);
  const { cloaked, exStyle } = api.windowInfo(hwnd);
  return {
    foreground, rank, frontRank, cloaked, topmost: !!(exStyle & 8),
    aboveForeground: rank >= 0 && frontRank >= 0 ? rank < frontRank : null,
  };
}

export function raisePreview(win: BrowserWindow, api: string[]) {
  const state = {
    id: win.id, packaged: app.isPackaged, api, bounds: win.getBounds(),
    isVisible: win.isVisible(), isMinimized: win.isMinimized(), isAlwaysOnTop: win.isAlwaysOnTop(),
    isFocused: win.isFocused(),
  };
  const record = (result: object) => logCrash('preview-raise', { ...state, ...result });
  if (process.platform === 'darwin') {
    void foregroundBundle().then(foreground => record({ foreground }), () => record({ foreground: null }));
    return;
  }
  try {
    const hwnd = win.getNativeWindowHandle().readUInt32LE();
    const before = win32().foreground();
    // Chromium は既に最前面のときに同じ level を指定しても並べ直さない。
    // 最後の操作を HWND_TOPMOST + SWP_NOACTIVATE にする。入力先は変えない。
    api.push('SetWindowPos:HWND_TOPMOST|SWP_NOACTIVATE');
    const ok = win32().setTopmost(hwnd, true);
    record({ hwnd, foregroundBeforeNative: before, ok, ...windowsOrder(hwnd) });
  } catch {
    record({ foreground: null, ok: false });
  }
}
