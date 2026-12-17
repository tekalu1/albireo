// 案 A：画面の右下の角の小さな星。押すとその場でメインの画面（小）に開く。持ち主：単位 A。
// 1 枚の透明な窓を、大きさを変えずに置く（開閉のばねで窓が揺れないように）。
// 窓は星・吹き出し・開いた画面・借りる知らせが入る大きさで、何も無い所のクリックは下の窓へ通す（win:hit）。
import { app, BrowserWindow, screen } from 'electron';
import type { MainWindowMode } from '@shared/app';
import { loadPage, secureWebPreferences } from './pages';
import { cornerBounds, drift, within } from './main-geom';

// 中身の位置は orb.css：.res は窓の右から --sp-6（32）・下から --sp-5（24）。
// 幅＝32 ＋ パネル 380 ＋ 左の影の余白 52。高さ＝24 ＋ パネル 520 ＋ 隙間 12 ＋ 知らせ 56 ＋ 上の影の余白 68
const SIZE = { w: 464, h: 680 };
const RES_RIGHT = 32;
const RES_BOTTOM = 24;
const ORB_SIZE = 64;
const PANEL = { w: 380, h: 520 }; // tokens.css の --sz-panel-w・--sz-panel-h

/**
 * 最前面の段。Windows の 'floating' は Electron が「タスクバーの後ろ」に置く段で、タスクバーが最前面を外れた拍子に
 * 窓も最前面から落ち、ほかのアプリの後ろに回る（実機 で確かめた不具合）。'screen-saver' はタスクバーより前に置く。
 * Mac では全画面の Space の上にも出す段（Pleiad の computer-overlay と同じ）
 */
export const TOP_LEVEL = 'screen-saver';
/** ポインターが部品のこの距離（DIP）まで来たら、クリックを受ける形に切り替えておく */
const APPROACH = 8;
/** ポインターを見る間隔（ms）。窓の四角の中は細かく、外は粗く */
const POLL_NEAR = 16;
const POLL_FAR = 50;

/** 煙試験（tests/smoke）と更新の画面写し：人の画面に見える形で出さない・焦点もクリックも取らない */
const SMOKE = !!process.env.ALBIREO_SMOKE_DIR || !!process.env.ALBIREO_UPDATE_SHOTS;
let win: BrowserWindow | null = null;
let mode: MainWindowMode = 'orb';
/** いま窓がクリックを受けているか（＝setIgnoreMouseEvents(false)） */
let hit = false;
/** 画面（renderer）が「ポインターの下に部品がある」と言っているか（吹き出し・知らせなど） */
let pageHit = false;
/** 本体がポインターの位置から見て、星・開いた画面の上（手前 APPROACH を含む）か */
let nearHit = false;

function bounds(): Electron.Rectangle {
  return cornerBounds(screen.getPrimaryDisplay().workArea, SIZE);
}

/**
 * 角へ置く。Windows で拡大率が 100% 以外だと、作った窓が数 DIP 大きく出て、右と下が作業領域の外（タスクバーの下）へ
 * はみ出す（175% で 464×680 が 821×1196 の画素になった）。置き直すと正しい大きさになるので、ずれていたら置き直す。
 */
function place(): void {
  if (!win || win.isDestroyed()) return;
  const want = bounds();
  win.setBounds(want);
  if (drift(win.getBounds(), want) > 1) win.setBounds(want);
  orbMoved();
}

/** 最前面を取り直す（ほかの最前面の窓・タスクバーの後ろに回っていたら前へ） */
function raise(): void {
  if (!win || win.isDestroyed()) return;
  win.setAlwaysOnTop(true, TOP_LEVEL);
}

export function createMainWindow(): BrowserWindow {
  win = new BrowserWindow({
    ...bounds(),
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    title: 'Albireo',
    backgroundColor: '#00000000',
    webPreferences: secureWebPreferences(),
  });
  win.setAlwaysOnTop(true, TOP_LEVEL);
  // Mac では全画面の Space の上にも出す（Pleiad の computer-overlay と同じ）
  if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  place();
  // 最初は全部を下へ通す。星・開いた画面の上に来たら受ける（pollPointer）。吹き出しなどは画面が win:hit で知らせる
  win.setIgnoreMouseEvents(true, { forward: true });
  hit = false; pageHit = false; nearHit = false;
  // 煙試験は画面に出さない：不透明度 0・入力は全部下へ通す・焦点を取らない形で出し、capturePage で撮る。
  // （隠した窓は撮るときにしか描き直さず、動きの途中の古い絵が写るため、F の画面写しと同じ「見えない形で出す」にする）
  if (SMOKE) win.setOpacity(0);
  win.once('ready-to-show', () => { win?.showInactive(); place(); raise(); });
  void loadPage(win, 'main');
  // ほかのアプリへ移ったら、最前面を取り直す（そのアプリが最前面の窓でも、星とパネルを前に保つ）
  win.on('blur', raise);
  win.on('closed', () => { win = null; if (pollT) clearTimeout(pollT); pollT = null; });
  // 画面の大きさ・タスクバー・拡大率が変わったら角へ置き直す
  screen.on('display-metrics-changed', place);
  screen.on('display-added', place);
  screen.on('display-removed', place);
  if (!SMOKE) pollPointer();
  return win;
}

/**
 * ポインターを本体で見て、星・開いた画面の上（手前 APPROACH を含む）に来たら、先にクリックを受ける形へ切り替える。
 * 画面（renderer）の win:hit だけに頼ると、forward で届く動きを待ってから切り替えるため、Windows では
 * 部品の上に来てすぐのクリックが下の窓（エクスプローラーなど）へ抜けていた（実機 で確かめた不具合）。
 */
let pollT: ReturnType<typeof setTimeout> | null = null;
let inWindow = false;
function pollPointer(): void {
  pollT = null;
  if (!win || win.isDestroyed()) return;
  const p = screen.getCursorScreenPoint();
  const now = win.isVisible() && within(p, win.getBounds());
  // 窓の四角に入ったら最前面を取り直す（触る前に、ほかの窓の後ろから前へ）
  if (now && !inWindow) raise();
  inWindow = now;
  nearHit = now && within(p, mode === 'panel' ? getPanelBounds() : getOrbBounds(), APPROACH);
  applyHit();
  pollT = setTimeout(pollPointer, now ? POLL_NEAR : POLL_FAR);
}

function applyHit(): void {
  const on = pageHit || nearHit;
  if (on === hit || !win || win.isDestroyed() || SMOKE) return;
  hit = on;
  win.setIgnoreMouseEvents(!on, { forward: true });
}

export function setMainMode(m: MainWindowMode): void {
  if (m !== mode) reported = null;
  mode = m;
  if (!win || win.isDestroyed()) return;
  // 開いたら入力欄にすぐ打てるように窓へ焦点を移す。閉じたら焦点を手放す（人の作業へ戻す）
  if (m === 'panel' && !SMOKE) {
    raise();
    // Dock を隠している Mac では、隠れているアプリを前面へ戻さないと窓に焦点が入らない
    if (process.platform === 'darwin') app.focus({ steal: true });
    win.focus();
  }
  else if (win.isFocused()) win.blur();
  win.webContents.send('win:mainMode', { mode: m });
  if (pollT && !SMOKE) { clearTimeout(pollT); pollPointer(); } // 開いた・閉じたその場で受ける所を合わせる
}

/** 画面が「ポインターの下に部品がある」と言ったときもクリックを受ける（吹き出し・借りる知らせなど） */
export function setMainHit(on: boolean): void {
  pageHit = on;
  applyHit();
}

export const getMainWindow = (): BrowserWindow | null => win;

/** 画面の中のキャラの位置（星か、開いた画面のキャラ）。画面が報告した値があればそれを使う */
let reported: Electron.Rectangle | null = null;

const orbMoves = new Set<() => void>();
/** 星の場所（getOrbBounds の値）が変わったら呼ぶ。E のコンテンツの窓が content:orb で出どころを置き直す */
export function onOrbMove(fn: () => void): () => void {
  orbMoves.add(fn);
  return () => orbMoves.delete(fn);
}
let lastOrb = '';
function orbMoved(): void {
  const key = JSON.stringify(getOrbBounds());
  if (key === lastOrb) return;
  lastOrb = key;
  for (const fn of orbMoves) { try { fn(); } catch { /* 受け手の失敗で他を止めない */ } }
}

/** 画面（renderer）が測った、窓の中の星（またはキャラ）の四角を受ける。app-ipc が呼ぶ */
export function reportOrbRect(r: Electron.Rectangle | null): void {
  reported = r;
  orbMoved();
}

/**
 * 開いたメインの画面（パネル）の四角（画面の座標・DIP）。閉じていても、開いたときに出る場所を返す。
 * F の設定の窓が、パネルの左に板を並べるのに使う（orb.css の .res-a：右から --sp-6・下から --sp-5、--sz-panel-w × --sz-panel-h）
 */
export function getPanelBounds(): Electron.Rectangle {
  const b = win && !win.isDestroyed() ? win.getBounds() : bounds();
  return { x: b.x + b.width - RES_RIGHT - PANEL.w, y: b.y + b.height - RES_BOTTOM - PANEL.h, width: PANEL.w, height: PANEL.h };
}

/**
 * 星の位置（画面の座標・DIP）。E のコンテンツの窓が「星から出る・星へ戻る」の出どころに使う。
 * 星の形のときは右下の星、開いた画面のときはパネルの中のキャラの四角を返す。窓が無ければ、置くはずの場所。
 */
export function getOrbBounds(): Electron.Rectangle {
  const b = win && !win.isDestroyed() ? win.getBounds() : bounds();
  if (reported) return { x: b.x + reported.x, y: b.y + reported.y, width: reported.width, height: reported.height };
  return { x: b.x + b.width - RES_RIGHT - ORB_SIZE, y: b.y + b.height - RES_BOTTOM - ORB_SIZE, width: ORB_SIZE, height: ORB_SIZE };
}

/** いまの形（星か開いた画面か） */
export const getMainMode = (): MainWindowMode => mode;
