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
  if (m !== mode) reported = null;
  mode = m;
  if (!win) return;
  win.setBounds(boundsFor(m));
  if (m === 'panel') win.focus();
  win.webContents.send('win:mainMode', { mode: m });
}

export const getMainWindow = (): BrowserWindow | null => win;

// 窓の中の星の場所（orb.css：右下から --sp-5＝24 の隙間に --sz-orb＝64 の星）
const ORB_INSET = 24;
const ORB_SIZE = 64;
/** 画面の中のキャラの位置（星か、開いた画面のキャラ）。画面が報告した値があればそれを使う */
let reported: Electron.Rectangle | null = null;

/** 画面（renderer）が測った、窓の中の星（またはキャラ）の四角を受ける。app-ipc が呼ぶ */
export function reportOrbRect(r: Electron.Rectangle | null): void {
  reported = r;
}

/**
 * 星の位置（画面の座標・DIP）。E のコンテンツの窓が「星から出る・星へ戻る」の出どころに使う。
 * 星の形のときは右下の星、開いた画面のときはパネルの中のキャラの四角を返す。窓が無ければ、置くはずの場所。
 */
export function getOrbBounds(): Electron.Rectangle {
  const b = win && !win.isDestroyed() ? win.getBounds() : boundsFor(mode);
  if (reported) return { x: b.x + reported.x, y: b.y + reported.y, width: reported.width, height: reported.height };
  return { x: b.x + b.width - ORB_INSET - ORB_SIZE, y: b.y + b.height - ORB_INSET - ORB_SIZE, width: ORB_SIZE, height: ORB_SIZE };
}

/** いまの形（星か開いた画面か） */
export const getMainMode = (): MainWindowMode => mode;
