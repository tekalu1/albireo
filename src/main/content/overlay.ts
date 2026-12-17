// コンテンツの窓を並べる、透明な 1 枚の窓。持ち主：単位 E。
// - 主の画面の作業領域を覆う。焦点を取らず（focusable:false・showInactive）、何も無い所はマウスを下の窓へ素通しする
// - 人が窓を押したときだけ焦点を受ける（コメントを打てるように）。離れたら焦点を取らない形に戻す
// - 星（A の窓）はいつもこの窓より手前（moveTop）
import { BrowserWindow, nativeTheme, screen } from 'electron';
import type { Rect } from '@shared/content';
import { loadSettings } from '../store/settings';
import { getMainWindow, getOrbBounds } from '../windows/main-window';
import { loadPage, secureWebPreferences } from '../windows/pages';

let win: BrowserWindow | null = null;
let ready: Promise<void> | null = null;
let markReady: (() => void) | null = null;
/** 画面写しのときは、撮影用の窓（机つき）をここに差す */
let shotWin: BrowserWindow | null = null;

export const theme = (): 'light' | 'dark' => {
  const t = loadSettings().theme;
  return t === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : t;
};
export const lang = (): 'ja' | 'en' => loadSettings().lang;

const workArea = (): Electron.Rectangle => screen.getPrimaryDisplay().workArea;

/** 星の場所（透明な窓の中の px） */
export function orbInOverlay(): Rect {
  const o = getOrbBounds(), wa = workArea();
  return { x: o.x - wa.x, y: o.y - wa.y, width: o.width, height: o.height };
}

export function setShotWindow(w: BrowserWindow | null): void {
  shotWin = w;
  ready = w ? new Promise<void>((r) => { markReady = r; }) : null;
}

export const overlay = (): BrowserWindow | null => (shotWin && !shotWin.isDestroyed() ? shotWin : win && !win.isDestroyed() ? win : null);

/** 画面の側が content:ready を呼んだ */
export function overlayReady(): void {
  markReady?.();
  markReady = null;
}

/** 窓を用意して、画面の側の用意ができるまで待つ */
export async function ensureOverlay(): Promise<BrowserWindow> {
  if (shotWin && !shotWin.isDestroyed()) { await ready; return shotWin; }
  if (win && !win.isDestroyed()) { await ready; return win; }
  const wa = workArea();
  win = new BrowserWindow({
    x: wa.x, y: wa.y, width: wa.width, height: wa.height,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    title: 'Albireo — content',
    backgroundColor: '#00000000',
    webPreferences: secureWebPreferences(),
  });
  // Windows の 'floating' は Electron がタスクバーの後ろに置く段で、ほかのアプリの後ろに回る。星と同じ段にする（A の main-window の TOP_LEVEL）
  win.setAlwaysOnTop(true, 'screen-saver');
  if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setIgnoreMouseEvents(true, { forward: true });
  win.on('blur', () => win?.setFocusable(false));
  win.on('closed', () => { win = null; ready = null; });
  ready = new Promise<void>((r) => { markReady = r; });
  void loadPage(win, 'content', { theme: theme(), lang: lang() });
  await ready;
  return win;
}

/** 窓があるときだけ見せる（焦点は取らない）。星は手前に */
export function showOverlay(): void {
  const w = overlay();
  if (!w || w === shotWin) return;
  if (!w.isVisible()) w.showInactive();
  getMainWindow()?.moveTop();
}

export function hideOverlay(): void {
  if (win && !win.isDestroyed() && win.isVisible()) {
    win.setIgnoreMouseEvents(true, { forward: true });
    win.hide();
  }
}

/** マウスが窓の上にあるか（無ければ下の窓へ素通し） */
export function setHit(over: boolean): void {
  if (!win || win.isDestroyed()) return;
  win.setIgnoreMouseEvents(!over, { forward: true });
}

/** 人が窓を押した：文字を打てるように焦点を渡す */
export function takeFocus(): void {
  if (!win || win.isDestroyed()) return;
  // 本物の窓の確かめ（ALBIREO_E_LIVE）では、人の前面の窓から焦点を取らない
  if (process.env.ALBIREO_E_LIVE) return;
  win.setFocusable(true);
  win.focus();
}
