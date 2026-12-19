import type { BrowserWindow } from 'electron';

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
