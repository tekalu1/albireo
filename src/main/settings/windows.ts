// 設定・オンボーディングの窓。持ち主：単位 F。
import { BrowserWindow } from 'electron';
import { loadPage, secureWebPreferences } from '../windows/pages';

type Page = 'settings' | 'onboarding';
const open = new Map<string, BrowserWindow>();

const SIZE: Record<Page, { width: number; height: number; minWidth: number; minHeight: number }> = {
  settings: { width: 560, height: 720, minWidth: 420, minHeight: 520 },
  onboarding: { width: 960, height: 640, minWidth: 720, minHeight: 560 },
};

/** A の win:open からも呼ばれる（返り値は void のまま） */
export function openPageWindow(page: Page, query: Record<string, string> = {}): void {
  ensurePageWindow(page, query);
}

export function ensurePageWindow(page: Page, query: Record<string, string> = {}): BrowserWindow {
  const had = open.get(page);
  if (had && !had.isDestroyed()) { had.show(); had.focus(); return had; }
  const win = new BrowserWindow({
    ...SIZE[page],
    show: false,
    title: 'Albireo',
    backgroundColor: '#0b0c0f',
    autoHideMenuBar: true,
    webPreferences: secureWebPreferences(),
  });
  // 煙試験・画面写しのときは人の前面を奪わない
  win.once('ready-to-show', () => (process.env.ALBIREO_SHOT_DIR ? win.showInactive() : win.show()));
  void loadPage(win, page, query);
  win.on('closed', () => open.delete(page));
  open.set(page, win);
  return win;
}

export function closePageWindow(page: Page): void {
  const w = open.get(page);
  if (w && !w.isDestroyed()) w.close();
}

export const pageWindow = (page: Page): BrowserWindow | undefined => {
  const w = open.get(page);
  return w && !w.isDestroyed() ? w : undefined;
};
