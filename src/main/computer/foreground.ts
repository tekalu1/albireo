import type { BrowserWindow } from 'electron';
import { isPreviewNativeWindow } from '../content/preview-window-registry';

type Native = {
  foreground(): number;
  windowInfo(hwnd: number): { pid: number; visible: boolean; iconic: boolean; cloaked: boolean; hung: boolean };
  processPath(pid: number): string | null;
  setForeground(hwnd: number): boolean;
};

// WM_ACTIVATE の lParam は、こちらがアクティブになったときに焦点を失った窓。
// 窓の並び順から推測しない。前の窓が分からなければ既存の自己入力防止に任せる。
const WM_ACTIVATE = 0x0006;
export function panelFocus(api: Native, browser: RegExp) {
  let previous: { panel: number; hwnd: number; pid: number } | undefined;
  let started: string | undefined;
  return {
    watch(win: BrowserWindow) {
      const panel = win.getNativeWindowHandle().readUInt32LE();
      win.hookWindowMessage(WM_ACTIVATE, (state, other) => {
        previous = undefined;
        if (!state.readUInt16LE()) return;
        const hwnd = other.readUInt32LE();
        if (!hwnd) return;
        const { pid } = api.windowInfo(hwnd);
        if (pid && (pid !== process.pid || isPreviewNativeWindow(hwnd))) previous = { panel, hwnd, pid };
      });
    },
    start(owner: string) {
      if (started === owner) return;
      started = owner;
      if (!previous) return;
      const { panel, hwnd, pid } = previous;
      previous = undefined;
      if (api.foreground() !== panel) return;
      const w = api.windowInfo(hwnd);
      if (w.pid !== pid || !w.visible || w.iconic || w.cloaked || w.hung) return;
      if (pid === process.pid && !isPreviewNativeWindow(hwnd)) return;
      const path = api.processPath(pid);
      if (path && !browser.test(path) && api.foreground() === panel) api.setForeground(hwnd);
    },
  };
}
