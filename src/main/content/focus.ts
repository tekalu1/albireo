import type { BrowserWindow } from 'electron';

// Windows ではプレビューの初回表示（show → focus）も再表示（restore → focus）も
// 入力先を変えず、通常の窓の一番前に移す。
export function previewWindowClass(Base: typeof BrowserWindow): typeof BrowserWindow {
  return class extends Base {
    override show() { this.showInactive(); }
    override restore() { this.showInactive(); }
    override focus() {
      // moveTop だけでは他アプリの後ろに残る。最前面の指定はすぐに戻す。
      if (this.isAlwaysOnTop()) return this.moveTop();
      this.setAlwaysOnTop(true);
      this.setAlwaysOnTop(false);
    }
  };
}

interface Preview {
  win: BrowserWindow;
  shown: boolean;
  active: string | null;
  tabs: { id: string; url: string }[];
}

// ピンの有無に関わらず、今そのタブを持っている窓で切り替える。
export function focusTab(entries: Iterable<Preview>, url: string) {
  for (const entry of entries) {
    const { win } = entry;
    if (win.isDestroyed() || !entry.shown) continue;
    const tab = entry.tabs.find(t => t.url === url);
    if (!tab) continue;
    entry.active = tab.id;
    win.webContents.send('pleiad:preview-activate', tab.id);
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (win.isFocused()) return 'focused';
    win.moveTop();
    return 'raised';
  }
  return 'missing';
}
