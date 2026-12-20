// ノートの窓（議事録の独立した窓）。閉じても録音は続く（録音は声の隠れ窓が持つ）。パネルの帯や星から開き直せる。
// 広め（2 ペイン）と細め（1 ペインのタブ）を切り替え、ピン留めで最前面に置く。
import { BrowserWindow, screen } from 'electron';
import { sendTo } from '../ipc/handle';
import { loadPageWithRetry, secureWebPreferences } from '../windows/pages';

/** 広め（2 ペイン）と細め（1 ペイン）の大きさ。中身の大きさ */
const SIZE = { wide: { width: 960, height: 640 }, narrow: { width: 420, height: 640 } } as const;
const MIN = { width: 360, height: 420 };

let win: BrowserWindow | null = null;
let pinned = false;

export const notesWindow = (): BrowserWindow | null => (win && !win.isDestroyed() ? win : null);

/** 開くか前に出し、見せるノートを渡す（id が null なら録音中のノートか一覧） */
export function openNotesWindow(id: string | null): BrowserWindow {
  const open = notesWindow();
  if (open) {
    if (open.isMinimized()) open.restore();
    open.show();
    open.focus();
    sendTo(open, 'notes:show', { id });
    return open;
  }
  const made = new BrowserWindow({
    ...SIZE.wide,
    minWidth: MIN.width,
    minHeight: MIN.height,
    useContentSize: true,
    show: false,
    title: 'Albireo',
    frame: false,
    backgroundColor: '#0d0d0e',
    fullscreenable: false,
    alwaysOnTop: pinned,
    webPreferences: secureWebPreferences(),
  });
  win = made;
  made.once('ready-to-show', () => { if (!process.env.ALBIREO_SMOKE_DIR) made.show(); });
  made.webContents.once('did-finish-load', () => sendTo(made, 'notes:show', { id }));
  made.on('closed', () => { if (win === made) win = null; });
  void loadPageWithRetry(made, 'notes', id ? { id } : {}).catch((error) => {
    console.error('[notes] could not load the notes window', error);
    if (!made.isDestroyed()) made.destroy();
  });
  return made;
}

export function pinNotesWindow(on: boolean): boolean {
  pinned = on;
  notesWindow()?.setAlwaysOnTop(on, 'floating');
  return pinned;
}

/** 幅を替える（高さと左上はそのまま。画面からはみ出すときは左へ寄せる） */
export function layoutNotesWindow(wide: boolean): void {
  const w = notesWindow();
  if (!w) return;
  const [, height] = w.getContentSize();
  const [x, y] = w.getPosition();
  const width = wide ? SIZE.wide.width : SIZE.narrow.width;
  const area = screen.getDisplayMatching(w.getBounds()).workArea;
  w.setContentSize(width, height);
  const right = x + w.getBounds().width;
  if (right > area.x + area.width) w.setPosition(Math.max(area.x, area.x + area.width - w.getBounds().width), y);
}

export function closeNotesWindow(): void {
  notesWindow()?.close();
}
