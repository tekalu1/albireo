// 設定・オンボーディングの窓。持ち主：単位 F。
import { BrowserWindow } from 'electron';
import { loadPage, secureWebPreferences } from '../windows/pages';

const open = new Map<string, BrowserWindow>();

export function openPageWindow(page: 'settings' | 'onboarding'): void {
  const had = open.get(page);
  if (had && !had.isDestroyed()) { had.focus(); return; }
  const win = new BrowserWindow({
    width: page === 'settings' ? 880 : 760,
    height: page === 'settings' ? 640 : 600,
    show: false,
    title: 'Albireo',
    backgroundColor: '#0b0c0f',
    autoHideMenuBar: true,
    webPreferences: secureWebPreferences(),
  });
  win.once('ready-to-show', () => win.show());
  void loadPage(win, page);
  win.on('closed', () => open.delete(page));
  open.set(page, win);
}
