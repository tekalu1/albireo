import type { BrowserWindow } from 'electron';

// 描画直後に文書が前に戻るのを防ぎ、説明の後は通常の重なり順に戻す。
const PREVIEW_FRONT_MS = 3000;

// 窓の表示と入力先の変更を切り離す。既存の窓では focus だけが呼ばれる。
export function previewWindowClass(Base: typeof BrowserWindow, platform: NodeJS.Platform): typeof BrowserWindow {
  return class extends Base {
    private release?: ReturnType<typeof setTimeout>;

    override show() { this.showInactive(); }
    override restore() { this.showInactive(); }
    override focus() {
      // Mac の showInactive は orderFrontRegardless で前へ出す。
      if (platform === 'darwin') return this.showInactive();
      // Windows で即座に解除すると、描画中に別の窓が前に戻れる。
      // 元から最前面の窓は解除しない。続けて描いたら最後の印から数える。
      if (!this.release && this.isAlwaysOnTop()) return this.moveTop();
      clearTimeout(this.release);
      this.setAlwaysOnTop(true, 'floating');
      this.moveTop();
      this.release = setTimeout(() => {
        this.release = undefined;
        if (!this.isDestroyed()) this.setAlwaysOnTop(false);
      }, PREVIEW_FRONT_MS);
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
