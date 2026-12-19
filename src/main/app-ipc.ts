// アプリ全体の IPC（app: / win:）。持ち主：単位 A。
import { app, BrowserWindow, shell } from 'electron';
import type { CharacterState, OperatingWhere } from '@shared/app';
import { broadcast, handle } from './ipc/handle';
import {
  answerMainParts, dragMain, getMainLayout, getMainWindow, goHome, nudgeMain, reportOrbRect, setAgentState, setDraft, setHidden, setMainHit, setMainMode, setPinned,
} from './windows/main-window';
import { popupMenu, setMenuState } from './windows/tray';
import { openPageWindow } from './settings/windows';
import { APP_ORIGIN } from './content/origin';

let state: CharacterState = 'on';
let where: OperatingWhere = null;
let off = false;

/** 状態が変わったら呼ぶ購読（本体の中で使う。更新が「AI の作業中か」を見るのに使う） */
const stateListeners = new Set<() => void>();
export function onAppStateChange(fn: () => void): () => void {
  stateListeners.add(fn);
  return () => stateListeners.delete(fn);
}

/** 全体の状態を変える。B（考える・話す）・C（操作）・D（聞く）が呼ぶ。OFF の間は off のまま流す */
export function setAppState(next: { state?: CharacterState; where?: OperatingWhere; title?: string }): void {
  state = next.state ?? state;
  where = next.where === undefined ? where : next.where;
  // title は覚えない（その知らせのときだけ渡す。札の文を残すのは描く側）
  broadcast('app:state', off ? { state: 'off', where: null } : { state, where, ...(next.title ? { title: next.title } : {}) });
  // Mac の全画面のアプリの上に出すか・AI の操作中か（承認済み 2026-12-18）
  setAgentState(off ? 'off' : state);
  for (const fn of stateListeners) { try { fn(); } catch { /* 受け手の失敗で他を止めない */ } }
}

/** いまの状態（OFF なら off） */
export const getAppState = (): { state: CharacterState; where: OperatingWhere; off: boolean } => ({ state: off ? 'off' : state, where, off });

/** 外の URL（http/https）はいつものブラウザーへ渡す。アプリの窓は新しく開かず、アプリの窓の中で外へ移らない */
function openOutside(url: string): void {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
}

/** アプリ自身のページか（dev は Vite のサーバー、build は同梱のファイル） */
function isAppUrl(url: string): boolean {
  const dev = process.env['ELECTRON_RENDERER_URL'];
  if (dev) {
    try { return new URL(url).origin === new URL(dev).origin; } catch { return false; }
  }
  // 主の窓とプレビューの窓は同梱のファイルを http の origin で読む（content/origin.ts。Pleiad のプレビューの写しが http の origin を要るため）
  return url.startsWith('file:') || url.startsWith(`${APP_ORIGIN}/`);
}

/** 全部の窓（あとで作るものも）に守りを付ける。窓より先に呼ぶ */
function guardNavigation(): void {
  app.on('web-contents-created', (_e, wc) => {
    wc.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
    wc.on('will-navigate', (e, url) => {
      if (isAppUrl(url)) return;
      e.preventDefault();
      openOutside(url);
    });
  });
}

export function registerApp(): void {
  guardNavigation();
  handle('app:info', () => ({ version: app.getVersion(), platform: process.platform, userData: app.getPath('userData') }));
  handle('win:setMainMode', ({ mode }) => setMainMode(mode));
  handle('win:open', ({ page }) => openPageWindow(page));
  handle('win:close', (_req, e) => BrowserWindow.fromWebContents(e.sender)?.close());
  handle('win:hit', ({ on, stop }) => setMainHit(on, stop));
  handle('win:orbRect', (r) => reportOrbRect(r));
  handle('win:parts', ({ id, rects }) => answerMainParts(id, rects));
  handle('win:menu', () => popupMenu(getMainWindow()));
  handle('win:menuState', (s) => setMenuState(s));
  // 星を動かす・隠す・ピン留め（承認済み 2026-12-18）
  handle('win:drag', ({ phase, kind, x, y }) => dragMain(phase, kind, x, y));
  handle('win:nudge', ({ dx, dy }) => nudgeMain(dx, dy));
  handle('win:place', ({ action }) => {
    if (action === 'home') goHome();
    else setHidden(action === 'hide');
  });
  handle('win:pin', ({ on }) => setPinned(on));
  handle('win:draft', ({ on }) => setDraft(on));
  handle('win:layout', () => getMainLayout());
  handle('app:setOff', ({ off: o }) => {
    off = o;
    if (!o) { state = 'on'; where = null; }
    setAppState({});
  });
}
