import type { BrowserWindow } from 'electron';

// 描画直後に文書が前に戻るのを防ぎ、説明の後は通常の重なり順に戻す。
const PREVIEW_FRONT_MS = 3000;

// 窓の表示と入力先の変更を切り離す。既存の窓では focus だけが呼ばれる。
export function previewWindowClass(Base: typeof BrowserWindow, platform: NodeJS.Platform,
  raised: (win: BrowserWindow, api: string[]) => void) {
  // Electron 44 の fromId / getAllWindows は constructor.name が BrowserWindow の窓だけを返す。
  // 無名の派生クラスにすると一覧から消えるため、生成したプレビューだけに適用する。
  return new Proxy(Base, {
    construct(Target, [options]) {
      const win = new Target(options);
      let release: ReturnType<typeof setTimeout> | undefined;
      let temporarySpaces = false;
      let temporaryTop = false;
      win.show = win.restore = () => win.showInactive();
      win.focus = () => {
        const mac = platform === 'darwin';
        const api: string[] = [];
        // 主窓が既に Dock を設定済み。Space を切り替えず、全画面の文書にも重ねる。
        if (!release) {
          temporarySpaces = mac && !win.isVisibleOnAllWorkspaces();
          temporaryTop = !win.isAlwaysOnTop();
        }
        if (temporarySpaces) {
          win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
          api.push('setVisibleOnAllWorkspaces');
        }
        // Windows の floating は Electron がタスクバーの後ろに置き直す。
        // 元から最前面の窓は解除しない。連続した描画は最後から数える。
        if (temporaryTop) {
          const level = mac ? 'floating' : 'screen-saver';
          win.setAlwaysOnTop(true, level);
          api.push('setAlwaysOnTop:' + level);
        }
        if (temporaryTop || temporarySpaces) {
          clearTimeout(release);
          release = setTimeout(() => {
            release = undefined;
            if (win.isDestroyed()) return;
            if (temporaryTop) win.setAlwaysOnTop(false);
            if (temporarySpaces) win.setVisibleOnAllWorkspaces(false, { skipTransformProcessType: true });
          }, PREVIEW_FRONT_MS);
        }
        win.showInactive();
        api.push('showInactive');
        raised(win, api);
      };
      return win;
    },
  });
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
    return 'raised';
  }
  return 'missing';
}
