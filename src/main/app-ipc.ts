// アプリ全体の IPC（app: / win:）。持ち主：単位 A。
import { app, BrowserWindow, shell } from 'electron';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CharacterState, OperatingWhere } from '@shared/app';
import { broadcast, handle } from './ipc/handle';
import {
  answerMainParts, dragMain, getMainLayout, getMainWindow, goHome, nudgeMain, reportOrbRect, setAgentState, setDraft, setHidden, setMainHit, setMainMode,
} from './windows/main-window';
import { popupMenu, setMenuState } from './windows/tray';
import { openPageWindow, pageWindow } from './settings/windows';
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

/** 外の URL（http/https と mailto）はいつものアプリへ渡す。アプリの窓は新しく開かず、アプリの窓の中で外へ移らない */
const EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);
function openOutside(url: string): void {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return; }
  if (!EXTERNAL_PROTOCOLS.has(parsed.protocol)) return;
  // 開くアプリが無い・OS に断られても、受け止めていない拒否を残さない
  void shell.openExternal(parsed.href).catch(() => undefined);
}

/** 同梱の画面（renderer フォルダー）のファイルか。任意の file: URL を通さない */
const rendererDir = join(__dirname, '../renderer');
function isAppFile(url: URL): boolean {
  if (url.protocol !== 'file:' || (url.hostname && url.hostname !== 'localhost')) return false;
  try {
    const rel = relative(rendererDir, resolve(fileURLToPath(url)));
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
  } catch { return false; }
}

/** アプリ自身のページか（dev は Vite のサーバー、build は同梱のファイル） */
export function isAppUrl(url: string): boolean {
  const dev = process.env['ELECTRON_RENDERER_URL'];
  try {
    const u = new URL(url);
    if (dev) return u.origin === new URL(dev).origin;
    // 主の窓とプレビューの窓は同梱のファイルを http の origin で読む（content/origin.ts。Pleiad のプレビューの写しが http の origin を要るため）
    if (u.origin === APP_ORIGIN) return true;
    return isAppFile(u);
  } catch { return false; }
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

// ---------- 画面から来る要求の形を確かめる ----------
// 型は画面の側の約束にすぎないので、本体へ届いた値は実行時に確かめてから使う（壊れた要求で窓の状態を壊さない）。
type Req = Record<string, unknown>;
const isReq = (v: unknown): v is Req => typeof v === 'object' && v !== null && !Array.isArray(v);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const isRect = (v: unknown): v is Electron.Rectangle => isReq(v) && isNum(v.x) && isNum(v.y) && isNum(v.width) && isNum(v.height) && v.width >= 0 && v.height >= 0;
const isPart = (v: unknown): v is Electron.Rectangle & { name: string } => isRect(v) && typeof (v as { name?: unknown }).name === 'string';

export function registerApp(): void {
  guardNavigation();
  handle('app:info', () => ({ version: app.getVersion(), platform: process.platform, userData: app.getPath('userData') }));
  handle('win:setMainMode', (req: unknown) => {
    if (!isReq(req)) return;
    if (req.mode === 'orb' || req.mode === 'compose') setMainMode(req.mode, { notify: false });
  });
  handle('win:open', (req: unknown) => {
    if (!isReq(req)) return;
    if (req.page === 'settings' || req.page === 'onboarding') openPageWindow(req.page);
  });
  // 閉じてよいのは、利用者が閉じられる画面（設定・オンボーディング）の最上位の枠だけ。星や隠れた窓は閉じさせない
  handle('win:close', (_req: unknown, e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win.isDestroyed() || e.senderFrame !== e.sender.mainFrame) return;
    if (win === pageWindow('settings') || win === pageWindow('onboarding')) win.close();
  });
  handle('win:hit', (req: unknown) => {
    if (!isReq(req) || !isBool(req.on) || (req.stop !== undefined && !isBool(req.stop))) return;
    setMainHit(req.on, req.stop ?? false);
  });
  handle('win:orbRect', (req: unknown) => {
    if (req === null) { reportOrbRect(null); return; }
    if (isRect(req)) reportOrbRect(req);
  });
  handle('win:parts', (req: unknown) => {
    if (!isReq(req) || !isId(req.id) || !Array.isArray(req.rects)) return;
    answerMainParts(req.id, req.rects.filter(isPart));
  });
  handle('win:menu', () => popupMenu(getMainWindow()));
  handle('win:menuState', (req: unknown) => {
    if (!isReq(req) || !isBool(req.muted) || !isBool(req.off)) return;
    setMenuState({ muted: req.muted, off: req.off });
  });
  // 星を動かす・隠す・ピン留め（承認済み 2026-12-18）
  handle('win:drag', (req: unknown) => {
    if (!isReq(req) || !isNum(req.x) || !isNum(req.y) || req.kind !== 'orb') return;
    if (req.phase !== 'start' && req.phase !== 'move' && req.phase !== 'end' && req.phase !== 'cancel') return;
    dragMain(req.phase, req.kind, req.x, req.y);
  });
  handle('win:nudge', (req: unknown) => {
    if (isReq(req) && isNum(req.dx) && isNum(req.dy)) nudgeMain(req.dx, req.dy);
  });
  handle('win:place', (req: unknown) => {
    if (!isReq(req)) return;
    if (req.action === 'home') goHome();
    else if (req.action === 'hide') setHidden(true);
    else if (req.action === 'show') setHidden(false);
  });
  handle('win:draft', (req: unknown) => {
    if (isReq(req) && isBool(req.on)) setDraft(req.on);
  });
  handle('win:layout', () => getMainLayout());
  handle('app:setOff', (req: unknown) => {
    if (!isReq(req) || !isBool(req.off)) return;
    off = req.off;
    if (!req.off) { state = 'on'; where = null; }
    setAppState({});
  });
}
