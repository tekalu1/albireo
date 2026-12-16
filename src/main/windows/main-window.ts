// 案 A：画面の右下の角の小さな星。押すとその場でメインの画面（小）に開く。持ち主：単位 A。
// 1 枚の透明な窓を、星（orb）とメインの画面（panel）の大きさで切り替える。
import { BrowserWindow, screen } from 'electron';
import type { MainWindowMode } from '@shared/app';
import { loadPage, secureWebPreferences } from './pages';

// tokens.css の --sz-orb（64）・--sz-panel-w/h（380×520）に、影とキャラのはみ出しの余白を足した大きさ
const SIZE: Record<MainWindowMode, { w: number; h: number }> = {
  orb: { w: 112, h: 112 },
  panel: { w: 428, h: 568 },
};
const EDGE = 16; // 作業領域の端からの隙間

let win: BrowserWindow | null = null;
let mode: MainWindowMode = 'orb';

function boundsFor(m: MainWindowMode): Electron.Rectangle {
  const wa = screen.getPrimaryDisplay().workArea;
  const { w, h } = SIZE[m];
  return { x: wa.x + wa.width - w - EDGE, y: wa.y + wa.height - h - EDGE, width: w, height: h };
}

export function createMainWindow(): BrowserWindow {
  win = new BrowserWindow({
    ...boundsFor(mode),
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    title: 'Albireo',
    backgroundColor: '#00000000',
    webPreferences: secureWebPreferences(),
  });
  win.setAlwaysOnTop(true, 'floating');
  win.once('ready-to-show', () => win?.showInactive());
  void loadPage(win, 'main');
  win.on('closed', () => { win = null; });
  return win;
}

export function setMainMode(m: MainWindowMode): void {
  mode = m;
  if (!win) return;
  win.setBounds(boundsFor(m));
  if (m === 'panel') win.focus();
  win.webContents.send('win:mainMode', { mode: m });
}

export const getMainWindow = (): BrowserWindow | null => win;
