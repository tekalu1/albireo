// 星の横に入力欄を出す常駐窓。
// 1 枚の透明な窓を、大きさを変えずに置く（開閉のばねで窓が揺れないように）。
// 窓は星・吹き出し・入力欄・借りる知らせが入る大きさで、何も無い所のクリックは下の窓へ通す（win:hit）。
// 承認済み 2026-12-18（mockups/albireo-movable-ux.html の ToBe-A と P1。docs/ui-rules.md の「星を動かす」）：
//   星は好きな所へ引いて動かせ、端・四隅の近くで離すと余白の位置へ吸い付く。置いた場所で開く向きを反転する。
//   一時的に隠すと、近い左右の端にタブだけ残る。置き場（画面・近い角・角からの距離）は設定に覚え、次の起動で戻す。
import { visibleWindow } from './mouse';
import { app, BrowserWindow, screen } from 'electron';
import type { CharacterState, MainLayout, MainWindowMode } from '@shared/app';
import { logCrash } from '../crash-log';
import { loadSettings, saveSettings } from '../store/settings';
import { loadPageWithRetry, secureWebPreferences } from './pages';
import {
  clampRect, drift, fromPlace, hiddenLayout, homeOrb, layoutFor, openDir, panelRectFor,
  snapRect, tabRect, toPlace, within, type DisplayLike, type OpenDir, type Rect, type SavedPlace,
} from './main-geom';
import { blurAction } from './main-blur';
import { MAIN_PARTS_ASK_MS } from '@shared/execution-limits';
import { isAiActing, isAiCalling, onAiCalling } from './ai-acting';

/**
 * 最前面の段。Windows の 'floating' は Electron が「タスクバーの後ろ」に置く段で、タスクバーが最前面を外れた拍子に
 * 窓も最前面から落ち、ほかのアプリの後ろに回る（実機 で確かめた不具合）。'screen-saver' はタスクバーより前に置く。
 * Mac では全画面の Space の上にも出す段（Pleiad の computer-overlay と同じ）
 */
export const TOP_LEVEL = 'screen-saver';
/** 星に着いた直後のクリックが下の窓へ抜けないよう、手前から受ける距離（DIP） */
const APPROACH = 8;
/** ポインターを見る間隔（ms）。窓の四角の中は細かく、外は粗く */
const POLL_NEAR = 16;
const POLL_FAR = 50;
/** 焦点が外れてから、ほかの Albireo の窓（設定の板など）へ移ったかを確かめるまでの間（ms）。焦点の知らせは外れる→入るの順に届く */
const BLUR_SETTLE_MS = 80;
/** Mac の全画面のアプリの上にも出す状態（待機のときは出さない。考える・話す・聞く・操作するの間だけ） */
const PRESENT_ON_FULLSCREEN = new Set<CharacterState>(['thinking', 'speaking', 'listening', 'operating']);

/** 煙試験（tests/smoke）と更新の画面写し：人の画面に見える形で出さない・焦点もクリックも取らない */
const SMOKE = !!process.env.ALBIREO_SMOKE_DIR || !!process.env.ALBIREO_UPDATE_SHOTS;
let win: BrowserWindow | null = null;
let mode: MainWindowMode = 'orb';
/** いま窓がクリックを受けているか（＝setIgnoreMouseEvents(false)） */
let hit = false;
/** 画面（renderer）が「ポインターの下に部品がある」と言っているか（吹き出し・知らせなど） */
let pageHit = false;
/** 画面が「ポインターの下に止める部品がある」と言っているか（AI の入力の呼び出しの間も押せる ■・キャラ） */
let pageStopHit = false;
/** 本体がポインターの位置から見て、星の上か */
let nearHit = false;

// ---------- 置き場 ----------
/** 星の四角（画面の座標・DIP。大きさは GEOM.ORB で測る） */
let orb: Rect | null = null;
/** 星のある画面 */
let displayId = 0;
/** 覚えている置き場（画面が外れた・解像度が変わったときは、ここから置き直す） */
let saved: SavedPlace | undefined;
/** 一時的に隠している（端のタブだけ） */
let hidden = false;
/** 入力欄に書きかけがある */
let draft = false;
/** ほかのアプリを押したので最前面を外している */
let behind = false;
/** いまの全体の状態（AI の操作中か・全画面の上に出すかを見る） */
let agentState: CharacterState = 'on';
let presentOnFull: boolean | null = null;
/** 引いている途中。向きは掴んだときのまま（途中で反転させない） */
let drag: null | { kind: 'orb'; sx: number; sy: number; orb0: Rect; dir: OpenDir; disp0: number } = null;
/** 設定の板の窓（F が渡す。開いていれば畳まずに後ろへ回す） */
let sheetProbe: () => BrowserWindow | undefined = () => undefined;

function displays(): DisplayLike[] {
  return screen.getAllDisplays().map((d) => ({ id: d.id, workArea: d.workArea }));
}
function primary(): DisplayLike {
  const p = screen.getPrimaryDisplay();
  return { id: p.id, workArea: p.workArea };
}
/** 星のある画面（外れていれば主の画面） */
function display(): DisplayLike {
  return displays().find((d) => d.id === displayId) ?? primary();
}
/** 覚えた置き場から星を置き直す（起動・画面の抜き差し・解像度の変更） */
function restore(): void {
  const r = fromPlace(saved, displays(), primary());
  orb = r.orb;
  displayId = r.display.id;
}
function ensureOrb(): Rect {
  if (!orb) {
    const s = loadSettings().place;
    saved = s;
    restore();
  }
  return orb!;
}
/** 今の向き（引いている間は掴んだときの向き） */
function dirNow(): OpenDir {
  return drag ? drag.dir : openDir(ensureOrb(), display().workArea);
}
function layoutNow() {
  return layoutFor(ensureOrb(), dirNow(), display().workArea);
}
function bounds(): Rect {
  return hidden ? hiddenLayout(ensureOrb(), display().workArea).win : layoutNow().win;
}

/** 画面（renderer）へ渡す、窓の中の置き場 */
export function getMainLayout(): MainLayout {
  const l = layoutNow();
  const h = hidden ? hiddenLayout(ensureOrb(), display().workArea) : null;
  return {
    dir: l.dir,
    orb: l.orb,
    hidden: h ? { side: h.side, tabY: h.tabY } : null,
    dragging: !!drag,
  };
}

/**
 * 置く。Windows で拡大率が 100% 以外だと、作った窓が数 DIP 大きく出て、右と下が作業領域の外（タスクバーの下）へ
 * はみ出す（175% で 464×680 が 821×1196 の画素になった）。置き直すと正しい大きさになるので、ずれていたら置き直す。
 */
function place(): void {
  if (!win || win.isDestroyed()) return;
  const want = bounds();
  win.setBounds(want);
  if (drift(win.getBounds(), want) > 1) win.setBounds(want);
  win.webContents.send('win:layout', getMainLayout());
  orbMoved();
  for (const fn of placeListeners) { try { fn(); } catch { /* 受け手の失敗で他を止めない */ } }
}

/** 置き場を覚える（最後の 1 つだけ） */
function remember(): void {
  saved = toPlace(ensureOrb(), display());
  if (SMOKE) return;
  try { saveSettings({ place: saved }); } catch { /* 書けなくても今の置き場は動かさない */ }
}

/** 画面の大きさ・タスクバー・拡大率が変わった・画面を抜き差しした：覚えた置き場から置き直す */
function onDisplays(): void {
  if (drag) return;
  restore();
  place();
}

/** 最前面を取り直す（ほかの最前面の窓・タスクバーの後ろに回っていたら前へ） */
function raise(): void {
  if (!win || win.isDestroyed()) return;
  win.setAlwaysOnTop(true, TOP_LEVEL);
}

/** ほかのアプリを押したが畳めない（設定の板・書きかけ）：最前面を外して、押したアプリの後ろへ回す */
function sendBehind(): void {
  if (!win || win.isDestroyed()) return;
  behind = true;
  win.setAlwaysOnTop(false);
  const sheet = sheetProbe();
  if (sheet && !sheet.isDestroyed()) sheet.setAlwaysOnTop(false);
}

/** 後ろへ回したのを前へ戻す（Albireo の窓に焦点が戻った・トレイを押した） */
export function bringFront(): void {
  if (!behind) return;
  behind = false;
  raise();
  const sheet = sheetProbe();
  if (sheet && !sheet.isDestroyed()) sheet.setAlwaysOnTop(true, process.platform === 'darwin' ? 'floating' : TOP_LEVEL);
}
export const isBehind = (): boolean => behind;

/** ほかのアプリへ移ったとき（main-blur.ts の決まり） */
function onBlurSettled(): void {
  if (!win || win.isDestroyed() || SMOKE) return;
  // 焦点がほかの Albireo の窓（設定の板・ノート・プレビュー）へ移っただけなら何もしない
  if (BrowserWindow.getFocusedWindow()) return;
  const sheet = sheetProbe();
  const act = blurAction({
    mode,
    sheetOpen: !!sheet && !sheet.isDestroyed() && sheet.isVisible(),
    draft,
    aiActive: aiActive(),
  });
  if (act === 'raise') raise();
  else if (act === 'behind') sendBehind();
  else setMainMode('orb');
}

/** 聞き取り中か、AI が PC を操作している間（その直後の少しの間を含む） */
function aiActive(): boolean {
  return isAiActing() || agentState === 'operating' || agentState === 'listening';
}

/**
 * 後ろへ回していても、AI の操作・聞き取りが始まったら最前面を取り戻す（承認済み 2026-12-18。
 * 「ただし、聞き取り中や AI が PC を操作している間とその直後は最前面を取り直す」）。
 * 焦点は奪わない（最前面の段を戻すだけ）
 */
function bringFrontIfAi(): void {
  if (behind && aiActive()) bringFront();
}
// AI の操作の呼び出しが始まったら、後ろへ回していた窓を前へ戻す（受け手の集まりに足すだけなので、読み込んだときに 1 回だけ付ける）
onAiCalling(bringFrontIfAi);

/** 画面・アプリの知らせの受け手を付けたか */
let hooked = false;

// ---------- 窓の出し直し ----------
/** 画面が落ちた後、開き直すまでの間（ms） */
const CRASH_REOPEN_MS = 500;
/** 続けて落ちたとみなす間（ms）と、その間に自動で開き直す回数。超えたら開き直さず、トレイなどから手で戻してもらう */
const CRASH_WINDOW_MS = 10_000;
const CRASH_REOPEN_LIMIT = 2;
const crashAt: number[] = [];
let reopenTimer: NodeJS.Timeout | undefined;
let quitting = false;
const closedListeners = new Set<() => void>();
const openedListeners = new Set<() => void>();

/** 星の窓が閉じた（閉じられた・落ちた）ら呼ぶ。声の隠れ窓など、本体の窓に結び付いた窓を片付ける */
export function onMainClosed(fn: () => void): () => void {
  closedListeners.add(fn);
  return () => closedListeners.delete(fn);
}

/** 星の窓を作った（開き直しを含む）ら呼ぶ。本体の窓が戻ったときに、結び付いた窓を開き直す */
export function onMainOpened(fn: () => void): () => void {
  openedListeners.add(fn);
  return () => openedListeners.delete(fn);
}

function notifyAll(listeners: Set<() => void>): void {
  for (const fn of [...listeners]) { try { fn(); } catch { /* 受け手の失敗で他を止めない */ } }
}

/** 画面に落ちた知らせ（render-process-gone）。落ちた窓は壊して作り直す。続けて落ちるときは開き直さない */
function reopenAfterCrash(): void {
  const now = Date.now();
  while (crashAt.length && now - crashAt[0] > CRASH_WINDOW_MS) crashAt.shift();
  crashAt.push(now);
  if (crashAt.length > CRASH_REOPEN_LIMIT) {
    console.error('[main] the star renderer keeps crashing; not reopening it automatically');
    return;
  }
  if (reopenTimer) return;
  reopenTimer = setTimeout(() => {
    reopenTimer = undefined;
    if (quitting || getMainWindow()) return;
    createMainWindow();
  }, CRASH_REOPEN_MS);
  reopenTimer.unref?.();
}

export function createMainWindow(): BrowserWindow {
  if (win && !win.isDestroyed()) return win;
  ensureOrb();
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
    // Mac では、ほかのアプリが前面のまま非アクティブな星をクリックしても、最初のクリックを中身へ届ける
    // （ホバーは焦点を取らずに使う設計なので、これが無いと星・■・タブへの最初のクリックが窓の前面化に消費される）
    acceptFirstMouse: true,
    backgroundColor: '#00000000',
    webPreferences: secureWebPreferences(),
  });
  win.setAlwaysOnTop(true, TOP_LEVEL);
  if (process.platform === 'darwin') {
    // Mac：全画面の Space の上にも出せる形にしておく（Dock を隠す。Pleiad の computer-overlay と同じ）。
    // 待機の間は全画面のアプリの上に出さない（承認済み 2026-12-18）。出すのは考える・話す・聞く・操作するの間だけ
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    presentOnFull = null;
    applyFullScreenPresence();
  }
  place();
  // 最初は全部を下へ通す。星の上に来たら受ける（pollPointer）。吹き出しなどは画面が win:hit で知らせる
  win.setIgnoreMouseEvents(true, { forward: true });
  hit = false; pageHit = false; pageStopHit = false; nearHit = false;
  // 煙試験は画面に出さない：不透明度 0・入力は全部下へ通す・焦点を取らない形で出し、capturePage で撮る。
  // （隠した窓は撮るときにしか描き直さず、動きの途中の古い絵が写るため、F の画面写しと同じ「見えない形で出す」にする）
  if (SMOKE) win.setOpacity(0);
  win.once('ready-to-show', () => {
    win?.showInactive(); place(); raise();
    // 開き直したときに compose のままなら、入力欄に焦点を移す（作った直後はまだ出ていないのでここで）
    if (mode === 'compose') focusMain();
  });
  void loadPageWithRetry(win, 'main').catch((error) => logCrash('loadPage', error));
  // 描画のプロセスが落ちたら、死んだ窓を壊して作り直す（透明な死んだ窓がクリックを受け続けないように）
  const self = win;
  win.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return;
    logCrash('render-process-gone', new Error(`star renderer ${details.reason} (exit code ${details.exitCode})`));
    if (!self.isDestroyed()) self.destroy();
    reopenAfterCrash();
  });
  win.on('closed', () => {
    if (win !== self) return;
    win = null;
    if (pollT) clearTimeout(pollT);
    pollT = null;
    notifyAll(closedListeners);
  });
  // 画面の大きさ・タスクバー・拡大率が変わった・画面を抜き差しした：覚えた置き場から置き直す
  if (!hooked) {
    // 窓を作り直しても、知らせの受け手は 1 回だけ付ける
    hooked = true;
    screen.on('display-metrics-changed', onDisplays);
    screen.on('display-added', onDisplays);
    screen.on('display-removed', onDisplays);
    // 終了が本当に進むとき（will-quit）は、落ちた窓の開き直しをしない
    app.on('will-quit', () => { quitting = true; });
    // AI の操作の呼び出しの間は、カーソルがどこにあってもクリックを下の窓へ通す（始まりと終わりで切り替え直す）
    onAiCalling(applyHit);
    if (!SMOKE) {
      // ほかのアプリを押したら（Albireo のどの窓にも焦点が無くなったら）、入力欄を畳む・後ろへ回す（main-blur.ts）
      app.on('browser-window-blur', () => { setTimeout(onBlurSettled, BLUR_SETTLE_MS); });
      // Albireo の窓に焦点が戻ったら、後ろへ回したのを前へ戻す
      app.on('browser-window-focus', () => bringFront());
    }
  }
  if (!SMOKE) pollPointer();
  notifyAll(openedListeners);
  return win;
}

/** 星の窓を用意する（閉じていたら作る） */
export function ensureMainWindow(): BrowserWindow {
  return win && !win.isDestroyed() ? win : createMainWindow();
}

/** 星を出して入力欄に焦点を移す（トレイ・二重起動・activate） */
export function openComposer(): void {
  ensureMainWindow();
  setMainMode('compose');
}

/** 星の窓へ送る。読み込み中なら読み終わってから送る（開き直した窓にも届くように） */
export function sendToMain(channel: string, payload: unknown): void {
  const w = ensureMainWindow();
  const send = () => { if (!w.isDestroyed()) w.webContents.send(channel, payload); };
  if (typeof w.webContents.isLoading === 'function' && w.webContents.isLoading()) w.webContents.once('did-finish-load', send);
  else send();
}

/**
 * ポインターを本体で見て、星の上に来たら、先にクリックを受ける形へ切り替える。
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
  // 窓の四角に入ったら最前面を取り直す（触る前に、ほかの窓の後ろから前へ）。
  // 入力欄はほかのアプリの後ろへ回したままにする（押せば前へ戻る。承認済み 2026-12-18 の P1）
  if (now && !inWindow && mode !== 'compose') raise();
  inWindow = now;
  nearHit = now && within(p, getOrbBounds(), APPROACH);
  applyHit();
  pollT = setTimeout(pollPointer, now ? POLL_NEAR : POLL_FAR);
}

function applyHit(): void {
  // 引いている間は窓の外へ出てもクリックを受け続ける（離す前に下の窓へ抜けないように）。
  // AI の入力の呼び出しの間は、透明な所へ打つ AI のクリックを Albireo が拾わないよう下へ通す。
  // ただし止める部品（■・キャラ）の上だけは人のクリックを受ける。AI がその部品を狙う操作は self-guard が先に断る
  const on = !!drag || (isAiCalling() ? pageStopHit : (pageHit || nearHit));
  if (on === hit || !win || win.isDestroyed() || SMOKE) return;
  hit = on;
  win.setIgnoreMouseEvents(!on, { forward: true });
}

/** 入力欄に焦点を移す。Dock を隠している Mac では、隠れているアプリを前面へ戻さないと窓に焦点が入らない */
function focusMain(): void {
  if (!win || win.isDestroyed() || SMOKE || !win.isVisible()) return;
  raise();
  if (process.platform === 'darwin') app.focus({ steal: true });
  win.focus();
}

export function setMainMode(m: MainWindowMode, { notify = true } = {}): void {
  if (m !== mode) reported = null;
  mode = m;
  if (!win || win.isDestroyed()) return;
  // 開いたら隠していたのを戻し、前へ出す
  if (m === 'compose' && hidden) { hidden = false; place(); }
  if (m === 'compose') bringFront();
  // 開いたら入力欄にすぐ打てるように窓へ焦点を移す。閉じたら焦点を手放す（人の作業へ戻す）
  if (m === 'compose') focusMain();
  else if (win.isFocused()) win.blur();
  if (m === 'orb') { behind = false; raise(); }
  // 画面からの要求を送り返すと、Tab で星に残した焦点が入力欄へ移ってしまう。
  // 開き直した窓はまだ読み込み中かもしれないので、読み終わってから送る
  if (notify) {
    const w = win;
    const send = () => { if (!w.isDestroyed()) w.webContents.send('win:mainMode', { mode: m }); };
    if (typeof w.webContents.isLoading === 'function' && w.webContents.isLoading()) w.webContents.once('did-finish-load', send);
    else send();
  }
  if (pollT && !SMOKE) { clearTimeout(pollT); pollPointer(); } // 開いた・閉じたその場で受ける所を合わせる
}

/** 画面が「ポインターの下に部品がある」と言ったときもクリックを受ける（吹き出し・借りる知らせなど） */
export function setMainHit(on: boolean, stop = false): void {
  pageHit = on;
  pageStopHit = stop;
  applyHit();
}

// ---------- 動かす（承認済み 2026-12-18 の ToBe-A） ----------
/** 星を引く。x・y は画面の座標（DIP） */
export function dragMain(phase: 'start' | 'move' | 'end' | 'cancel', kind: 'orb', x: number, y: number): void {
  if (phase === 'start') {
    const o = ensureOrb(), dir = dirNow();
    drag = { kind, sx: x, sy: y, orb0: o, dir, disp0: displayId };
    applyHit();
    return;
  }
  const d = drag;
  if (!d || d.kind !== kind) return;
  if (phase === 'cancel') {
    // 取り消し（pointercancel）：動かす前の場所・画面へ戻す（覚えていた置き場は変えない）
    orb = d.orb0; displayId = d.disp0;
    drag = null;
    applyHit();
    place();
    return;
  }
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  // ポインターのある画面で収める（ほかの画面へも引いて移せる）
  const disp = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) });
  const wa = disp.workArea;
  const dx = x - d.sx, dy = y - d.sy;
  orb = clampRect({ ...d.orb0, x: Math.round(d.orb0.x + dx), y: Math.round(d.orb0.y + dy) }, wa, 0);
  displayId = disp.id;
  if (phase === 'end') {
    // 端・四隅の近くで離したら、余白の位置へ吸い付く。
    orb = snapTo(orb, wa);
    drag = null;
    remember();
    applyHit();
  }
  place();
}

/** 吸い付けた四角（吸い付いたかの印は外す） */
function snapTo(r: Rect, wa: Rect): Rect {
  const { x, y, width, height } = snapRect(r, wa);
  return { x, y, width, height };
}

/** 焦点のある星を矢印キーで動かす（16、Shift で 64。モックの key） */
export function nudgeMain(dx: number, dy: number): void {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || drag) return;
  const o = ensureOrb();
  orb = clampRect({ ...o, x: o.x + dx, y: o.y + dy }, display().workArea);
  remember();
  place();
}

/** 元の位置に戻す（主の画面の右下の定位置。隠していたら戻す。開いていれば畳む） */
export function goHome(): void {
  if (mode === 'compose') setMainMode('orb');
  hidden = false;
  const p = primary();
  orb = homeOrb(p.workArea);
  displayId = p.id;
  remember();
  place();
}

/** 一時的に隠す（近い左右の端にタブだけ残す）・戻す */
export function setHidden(on: boolean): void {
  if (hidden === on) return;
  if (on && mode === 'compose') setMainMode('orb');
  hidden = on;
  place();
}
export const isHidden = (): boolean => hidden;

/** もう定位置（主の画面の右下）にあって、隠しても開いてもいないか（メニューの「元の位置に戻す」を押せなくする） */
export function isAtHome(): boolean {
  if (hidden || mode === 'compose') return false;
  const p = primary();
  return displayId === p.id && drift(ensureOrb(), homeOrb(p.workArea)) < 1;
}

/** 入力欄に書きかけがあるか（画面が知らせる） */
export function setDraft(on: boolean): void {
  draft = on;
}

/** 設定の板の窓を渡す（F。開いている間は、ほかのアプリを押しても畳まずに後ろへ回す） */
export function setSheetProbe(fn: () => BrowserWindow | undefined): void {
  sheetProbe = fn;
}

/**
 * 全体の状態を受ける（app-ipc の setAppState）。Mac では、待機の間は全画面のアプリの上に出さず、
 * 考える・話す・聞く・操作するの間だけ出す（承認済み 2026-12-18）
 */
export function setAgentState(s: CharacterState): void {
  agentState = s;
  applyFullScreenPresence();
  bringFrontIfAi();
}
function applyFullScreenPresence(): void {
  if (process.platform !== 'darwin' || !win || win.isDestroyed()) return;
  const on = PRESENT_ON_FULLSCREEN.has(agentState);
  if (on === presentOnFull) return;
  presentOnFull = on;
  // skipTransformProcessType：Dock の出し入れはしない（作ったときに 1 回隠した形のまま、全画面の上に出すかだけ替える）
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: on, skipTransformProcessType: true });
}

export const getMainWindow = (): BrowserWindow | null => win;

/** 画面の中のキャラの位置。画面が報告した値があればそれを使う */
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

const placeListeners = new Set<() => void>();
/** 窓を置き直したら呼ぶ（F の設定の板が、入力欄の横へ付いて行く） */
export function onPlaceChange(fn: () => void): () => void {
  placeListeners.add(fn);
  return () => placeListeners.delete(fn);
}

/** 画面（renderer）が測った、窓の中の星（またはキャラ）の四角を受ける。app-ipc が呼ぶ */
export function reportOrbRect(r: Electron.Rectangle | null): void {
  reported = r;
  orbMoved();
}

/** 画面（renderer）への、見えている部品の四角の問い合わせ（答え待ちの id → 受け取る関数）。問い合わせるのは判定のときだけ */
type Part = Electron.Rectangle & { name: string };
const partsAsks = new Map<number, (rects: Part[] | null) => void>();
let partsAskId = 0;

/** 画面の答え（win:parts）を受ける。app-ipc が呼ぶ。待ちが無い（遅れて届いた）答えは捨てる */
export function answerMainParts(id: number, rects: Part[]): void {
  partsAsks.get(id)?.(Array.isArray(rects) ? rects : []);
}

/** 画面に、窓の中の見えている部品（吹き出し・知らせ・書き込みの印・添付・端のタブなど）の四角を聞く。答えが無ければ null */
function askParts(): Promise<Part[] | null> {
  if (!win || !visibleWindow(win)) return Promise.resolve(null);
  const id = ++partsAskId;
  return new Promise((resolve) => {
    const done = (rects: Part[] | null) => { clearTimeout(timer); partsAsks.delete(id); resolve(rects); };
    const timer = setTimeout(() => done(null), MAIN_PARTS_ASK_MS);
    partsAsks.set(id, done);
    win!.webContents.send('win:partsAsk', { id });
  });
}

/**
 * メインの窓の、いま見えている UI の四角（画面の座標・DIP）。星・入力欄・画面に聞いた部品。
 * 窓の透明な所は含まない（そこは下のアプリへクリックが通る）。AI の座標操作を断るかの判定に使う（computer/self-guard.ts）。
 * 画面が答えないときは、星の四角だけ
 */
export async function getMainSurfaces(): Promise<Part[]> {
  const main = win;
  const parts = await askParts();
  if (!main || main !== win || !visibleWindow(main)) return [];
  const rects: Part[] = [{ ...getOrbBounds(), name: hidden ? 'etab' : 'b-orb' }];
  if (parts) {
    const b = main.getBounds();
    for (const r of parts) rects.push({ name: r.name, x: b.x + r.x, y: b.y + r.y, width: r.width, height: r.height });
  }
  return rects;
}

/** 星のある画面の作業領域（F の設定の板を収める） */
export function getMainWorkArea(): Rect {
  ensureOrb();
  return display().workArea;
}

/** 開く向き（F の設定の板を、入力欄のどちら側に出すか） */
export function getOpenDir(): OpenDir {
  return dirNow();
}

/**
 * 設定の窓を並べるために確保する領域（画面の座標・DIP）。
 */
export function getPanelBounds(): Electron.Rectangle {
  return panelRectFor(ensureOrb(), dirNow(), display().workArea);
}

/**
 * 星の位置（画面の座標・DIP）。E のコンテンツの窓が「星から出る・星へ戻る」の出どころに使う。
 * 隠しているときは端のタブ。窓が無ければ、置くはずの場所。
 */
export function getOrbBounds(): Electron.Rectangle {
  if (hidden) return tabRect(hiddenLayout(ensureOrb(), display().workArea));
  const b = win && !win.isDestroyed() ? win.getBounds() : bounds();
  if (reported) return { x: b.x + reported.x, y: b.y + reported.y, width: reported.width, height: reported.height };
  return { ...ensureOrb() };
}

/** いまの形（星か入力欄か） */
export const getMainMode = (): MainWindowMode => mode;

/** 試験用：置き場と書きかけを最初に戻す */
export function resetMainPlace(): void {
  orb = null; saved = undefined; displayId = 0; hidden = false; draft = false; behind = false; drag = null;
  agentState = 'on'; presentOnFull = null; reported = null; lastOrb = ''; mode = 'orb';
  crashAt.length = 0;
  if (reopenTimer) clearTimeout(reopenTimer);
  reopenTimer = undefined;
  quitting = false;
  for (const answer of [...partsAsks.values()]) answer(null);
}
