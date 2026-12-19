// 案 A：画面の角の小さな星。押すとその場でメインの画面（小）に開く。持ち主：単位 A。
// 1 枚の透明な窓を、大きさを変えずに置く（開閉のばねで窓が揺れないように）。
// 窓は星・吹き出し・開いた画面・借りる知らせが入る大きさで、何も無い所のクリックは下の窓へ通す（win:hit）。
// 承認済み 2026-12-18（mockups/albireo-movable-ux.html の ToBe-A と P1。docs/ui-rules.md の「星を動かす」）：
//   星は好きな所へ引いて動かせ、端・四隅の近くで離すと余白の位置へ吸い付く。置いた場所で開く向きを反転する。
//   一時的に隠すと、近い左右の端にタブだけ残る。置き場（画面・近い角・角からの距離）は設定に覚え、次の起動で戻す。
//   開いた画面のまま、ほかのアプリを押したら星へ畳む（ピン留め・設定の板・書きかけ・AI の操作のときは畳まない）。
import { app, BrowserWindow, screen } from 'electron';
import { ATTACH_DROP_RADIUS } from '@shared/attach';
import type { CharacterState, MainLayout, MainWindowMode } from '@shared/app';
import { sendTo } from '../ipc/handle';
import { loadSettings, saveSettings } from '../store/settings';
import { loadPage, secureWebPreferences } from './pages';
import {
  clampRect, drift, fromPlace, hiddenLayout, homeOrb, layoutFor, openDir, orbAtPanel, orbFromPanel, panelRectFor,
  snapRect, tabRect, toPlace, within, type DisplayLike, type OpenDir, type Rect, type SavedPlace,
} from './main-geom';
import { blurAction } from './main-blur';
import { MAIN_PARTS_ASK_MS } from '@shared/execution-limits';
import { isAiActing, isAiCalling, onAiCalling } from './ai-acting';
import { dragSessionActive, readDragPayload } from './pressed';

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
/** 本体がポインターの位置から見て、星・開いた画面の上（手前 APPROACH を含む）か */
let nearHit = false;

// ---------- 置き場 ----------
/** 星の四角（画面の座標・DIP。大きさは GEOM.ORB で測る）。開いた画面は星の角に付く */
let orb: Rect | null = null;
/** 星のある画面 */
let displayId = 0;
/** 覚えている置き場（画面が外れた・解像度が変わったときは、ここから置き直す） */
let saved: SavedPlace | undefined;
/** 一時的に隠している（端のタブだけ） */
let hidden = false;
/** 開いた画面のピン留め（最前面に置く）。保存しない */
let pinned = false;
/** 入力欄に書きかけがある */
let draft = false;
/** ほかのアプリを押したので最前面を外している */
let behind = false;
/** いまの全体の状態（AI の操作中か・全画面の上に出すかを見る） */
let agentState: CharacterState = 'on';
let presentOnFull: boolean | null = null;
/** 引いている途中。向きは掴んだときのまま（途中で反転させない） */
let drag: null | { kind: 'orb' | 'panel'; sx: number; sy: number; orb0: Rect; panel0: Rect; dir: OpenDir } = null;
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
    panel: l.panel,
    toastFlip: l.toastFlip,
    hidden: h ? { side: h.side, tabY: h.tabY } : null,
    pinned,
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
    pinned,
    sheetOpen: !!sheet && !sheet.isDestroyed() && sheet.isVisible(),
    draft,
    aiActive: isAiActing() || agentState === 'operating',
  });
  if (act === 'raise') raise();
  else if (act === 'behind') sendBehind();
  else setMainMode('orb');
}

/** 画面・アプリの知らせの受け手を付けたか */
let hooked = false;

export function createMainWindow(): BrowserWindow {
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
  // 最初は全部を下へ通す。星・開いた画面の上に来たら受ける（pollPointer）。吹き出しなどは画面が win:hit で知らせる
  win.setIgnoreMouseEvents(true, { forward: true });
  hit = false; pageHit = false; nearHit = false;
  // 煙試験は画面に出さない：不透明度 0・入力は全部下へ通す・焦点を取らない形で出し、capturePage で撮る。
  // （隠した窓は撮るときにしか描き直さず、動きの途中の古い絵が写るため、F の画面写しと同じ「見えない形で出す」にする）
  if (SMOKE) win.setOpacity(0);
  win.once('ready-to-show', () => { win?.showInactive(); place(); raise(); });
  void loadPage(win, 'main');
  win.on('closed', () => { win = null; if (pollT) clearTimeout(pollT); pollT = null; });
  // 画面の大きさ・タスクバー・拡大率が変わった・画面を抜き差しした：覚えた置き場から置き直す
  if (!hooked) {
    // 窓を作り直しても、知らせの受け手は 1 回だけ付ける
    hooked = true;
    screen.on('display-metrics-changed', onDisplays);
    screen.on('display-added', onDisplays);
    screen.on('display-removed', onDisplays);
    // AI の操作の呼び出しの間は、カーソルがどこにあってもクリックを下の窓へ通す（始まりと終わりで切り替え直す）
    onAiCalling(applyHit);
    if (!SMOKE) {
      // ほかのアプリを押したら（Albireo のどの窓にも焦点が無くなったら）、開いた画面を畳む・後ろへ回す（main-blur.ts）
      app.on('browser-window-blur', () => { setTimeout(onBlurSettled, BLUR_SETTLE_MS); });
      // Albireo の窓に焦点が戻ったら、後ろへ回したのを前へ戻す
      app.on('browser-window-focus', () => bringFront());
    }
  }
  if (!SMOKE) pollPointer();
  return win;
}

/**
 * ポインターを本体で見て、星・開いた画面の上（手前 APPROACH を含む）に来たら、先にクリックを受ける形へ切り替える。
 * 画面（renderer）の win:hit だけに頼ると、forward で届く動きを待ってから切り替えるため、Windows では
 * 部品の上に来てすぐのクリックが下の窓（エクスプローラーなど）へ抜けていた（実機 で確かめた不具合）。
 */
// ---------- ほかのアプリからのドラッグ＆ドロップ（macOS） ----------
// クリックを通さない窓には OS がドラッグのイベントを届けない（実機で確かめた）。そこで、ドラッグの間は
// ポインターとボタンを本体で見張り、落とせる場所の上で離されたら、ドラッグ用ペーストボードから中身を読んで添付にする。
type DropHandler = (files: string[], texts: string[]) => void;
let dropHandler: DropHandler | null = null;
let dragWasActive = false;
let dragHot: 'orb' | 'panel' | null = null;
/** 本体が受けたドロップ（ファイルのパス・テキスト）の渡し先。src/main/attach が付ける */
export function setDropHandler(fn: DropHandler): void { dropHandler = fn; }
/** 落とせる場所の上か（星の形なら星の中心から ATTACH_DROP_RADIUS、パネルならパネルの中） */
function dropHotAt(p: { x: number; y: number }): 'orb' | 'panel' | null {
  if (hidden) return null;
  if (mode === 'panel') return within(p, getPanelBounds()) ? 'panel' : null;
  const r = getOrbBounds();
  return Math.hypot(p.x - (r.x + r.width / 2), p.y - (r.y + r.height / 2)) <= ATTACH_DROP_RADIUS ? 'orb' : null;
}
function setDragHot(hot: 'orb' | 'panel' | null): void {
  if (hot === dragHot) return;
  dragHot = hot;
  if (win && !win.isDestroyed()) sendTo(win, 'attach:drag', { hot });
}

let pollT: ReturnType<typeof setTimeout> | null = null;
let inWindow = false;
function pollPointer(): void {
  pollT = null;
  if (!win || win.isDestroyed()) return;
  const p = screen.getCursorScreenPoint();
  const now = win.isVisible() && within(p, win.getBounds());
  // 窓の四角に入ったら最前面を取り直す（触る前に、ほかの窓の後ろから前へ）。
  // 開いた画面はほかのアプリの後ろへ回したままにする（押せば前へ戻る。承認済み 2026-12-18 の P1）
  if (now && !inWindow && mode !== 'panel') raise();
  inWindow = now;
  const dragging = dragSessionActive();
  if (dragging) {
    // 落とせる場所の上にいるときだけ窓を通す（下のアプリへ落ちないように）
    const hot = win.isVisible() ? dropHotAt(p) : null;
    setDragHot(hot);
    dragWasActive = true;
    nearHit = !!hot;
  } else {
    if (dragWasActive) {
      dragWasActive = false;
      const hot = win.isVisible() ? dropHotAt(p) : null;
      setDragHot(null);
      if (hot) {
        const payload = readDragPayload();
        if (payload.files.length || payload.texts.length) dropHandler?.(payload.files, payload.texts);
      }
    }
    const target = mode === 'panel' && !hidden ? getPanelBounds() : getOrbBounds();
    nearHit = now && within(p, target, APPROACH);
  }
  applyHit();
  pollT = setTimeout(pollPointer, now ? POLL_NEAR : POLL_FAR);
}

function applyHit(): void {
  // 引いている間は窓の外へ出てもクリックを受け続ける（離す前に下の窓へ抜けないように）。
  // AI が操作の呼び出しを走らせている間は、人のポインターの位置によらず全部下へ通す（星・パネルの上の点は
  // computer/self-guard.ts が先に断るので、AI の入力が Albireo に入らず、下のアプリにだけ届く）
  const on = !!drag || ((pageHit || nearHit) && !isAiCalling());
  if (on === hit || !win || win.isDestroyed() || SMOKE) return;
  hit = on;
  win.setIgnoreMouseEvents(!on, { forward: true });
}

export function setMainMode(m: MainWindowMode): void {
  if (m !== mode) reported = null;
  mode = m;
  if (!win || win.isDestroyed()) return;
  // 開いたら隠していたのを戻し、前へ出す
  if (m === 'panel' && hidden) { hidden = false; place(); }
  if (m === 'panel') bringFront();
  // 開いたら入力欄にすぐ打てるように窓へ焦点を移す。閉じたら焦点を手放す（人の作業へ戻す）
  if (m === 'panel' && !SMOKE) {
    raise();
    // Dock を隠している Mac では、隠れているアプリを前面へ戻さないと窓に焦点が入らない
    if (process.platform === 'darwin') app.focus({ steal: true });
    win.focus();
  }
  else if (win.isFocused()) win.blur();
  if (m === 'orb') { behind = false; raise(); }
  win.webContents.send('win:mainMode', { mode: m });
  if (pollT && !SMOKE) { clearTimeout(pollT); pollPointer(); } // 開いた・閉じたその場で受ける所を合わせる
}

/** 画面が「ポインターの下に部品がある」と言ったときもクリックを受ける（吹き出し・借りる知らせなど） */
export function setMainHit(on: boolean): void {
  pageHit = on;
  applyHit();
}

// ---------- 動かす（承認済み 2026-12-18 の ToBe-A） ----------
/** 星・開いた画面の見出しを引く。x・y は画面の座標（DIP） */
export function dragMain(phase: 'start' | 'move' | 'end' | 'cancel', kind: 'orb' | 'panel', x: number, y: number): void {
  if (phase === 'start') {
    const o = ensureOrb(), dir = dirNow();
    drag = { kind, sx: x, sy: y, orb0: o, panel0: panelRectFor(o, dir, display().workArea), dir };
    applyHit();
    return;
  }
  const d = drag;
  if (!d || d.kind !== kind) return;
  if (phase === 'cancel') { drag = null; applyHit(); place(); return; }
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  // ポインターのある画面で収める（ほかの画面へも引いて移せる）
  const disp = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) });
  const wa = disp.workArea;
  const dx = x - d.sx, dy = y - d.sy;
  if (kind === 'orb') {
    orb = clampRect({ ...d.orb0, x: Math.round(d.orb0.x + dx), y: Math.round(d.orb0.y + dy) }, wa, 0);
  } else {
    const p = clampRect({ ...d.panel0, x: Math.round(d.panel0.x + dx), y: Math.round(d.panel0.y + dy) }, wa, 0);
    orb = phase === 'end' ? orbFromPanel(snapTo(p, wa), wa) : orbAtPanel(p, d.dir);
  }
  displayId = disp.id;
  if (phase === 'end') {
    // 端・四隅の近くで離したら、余白の位置へ吸い付く。開いた画面は、中心のある側の角に星を戻す（向きもそこで決め直す）
    if (kind === 'orb') orb = snapTo(orb, wa);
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
  if (mode === 'panel') setMainMode('orb');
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
  if (on && mode === 'panel') setMainMode('orb');
  hidden = on;
  place();
}
export const isHidden = (): boolean => hidden;

/** もう定位置（主の画面の右下）にあって、隠しても開いてもいないか（メニューの「元の位置に戻す」を押せなくする） */
export function isAtHome(): boolean {
  if (hidden || mode === 'panel') return false;
  const p = primary();
  return displayId === p.id && drift(ensureOrb(), homeOrb(p.workArea)) < 1;
}

/** 開いた画面のピン留め（最前面に置く）。Albireo を終えるまで覚える */
export function setPinned(on: boolean): void {
  pinned = on;
  if (on) bringFront();
  if (win && !win.isDestroyed()) win.webContents.send('win:layout', getMainLayout());
}
export const isPinned = (): boolean => pinned;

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

const placeListeners = new Set<() => void>();
/** 窓を置き直したら呼ぶ（F の設定の板が、開いた画面の横へ付いて行く） */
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
const partsAsks = new Map<number, (rects: Electron.Rectangle[] | null) => void>();
let partsAskId = 0;

/** 画面の答え（win:parts）を受ける。app-ipc が呼ぶ。待ちが無い（遅れて届いた）答えは捨てる */
export function answerMainParts(id: number, rects: Electron.Rectangle[]): void {
  partsAsks.get(id)?.(Array.isArray(rects) ? rects : []);
}

/** 画面に、窓の中の見えている部品（吹き出し・知らせ・書き込みの印・添付・端のタブなど）の四角を聞く。答えが無ければ null */
function askParts(): Promise<Electron.Rectangle[] | null> {
  if (!win || win.isDestroyed() || !win.isVisible()) return Promise.resolve(null);
  const id = ++partsAskId;
  return new Promise((resolve) => {
    const done = (rects: Electron.Rectangle[] | null) => { clearTimeout(timer); partsAsks.delete(id); resolve(rects); };
    const timer = setTimeout(() => done(null), MAIN_PARTS_ASK_MS);
    partsAsks.set(id, done);
    win!.webContents.send('win:partsAsk', { id });
  });
}

/**
 * メインの窓の、いま見えている UI の四角（画面の座標・DIP）。星・開いた画面・画面に聞いた部品。
 * 窓の透明な所は含まない（そこは下のアプリへクリックが通る）。AI の座標操作を断るかの判定に使う（computer/self-guard.ts）。
 * 画面が答えないときは、星と開いたパネルの四角だけ
 */
export async function getMainSurfaces(): Promise<Electron.Rectangle[]> {
  const rects: Electron.Rectangle[] = [getOrbBounds()];
  if (mode === 'panel' && !hidden) rects.push(getPanelBounds());
  const parts = await askParts();
  if (parts && win && !win.isDestroyed()) {
    const b = win.getBounds();
    for (const r of parts) rects.push({ x: b.x + r.x, y: b.y + r.y, width: r.width, height: r.height });
  }
  return rects;
}

/** 星のある画面の作業領域（F の設定の板を収める） */
export function getMainWorkArea(): Rect {
  ensureOrb();
  return display().workArea;
}

/** 開く向き（F の設定の板を、開いた画面のどちら側に出すか） */
export function getOpenDir(): OpenDir {
  return dirNow();
}

/**
 * 開いたメインの画面（パネル）の四角（画面の座標・DIP）。閉じていても、開いたときに出る場所を返す。
 * F の設定の窓が、パネルの横に板を並べるのに使う
 */
export function getPanelBounds(): Electron.Rectangle {
  return panelRectFor(ensureOrb(), dirNow(), display().workArea);
}

/**
 * 星の位置（画面の座標・DIP）。E のコンテンツの窓が「星から出る・星へ戻る」の出どころに使う。
 * 星の形のときは星、開いた画面のときはパネルの中のキャラの四角を返す。隠しているときは端のタブ。窓が無ければ、置くはずの場所。
 */
export function getOrbBounds(): Electron.Rectangle {
  if (hidden) return tabRect(hiddenLayout(ensureOrb(), display().workArea));
  const b = win && !win.isDestroyed() ? win.getBounds() : bounds();
  if (reported) return { x: b.x + reported.x, y: b.y + reported.y, width: reported.width, height: reported.height };
  return { ...ensureOrb() };
}

/** いまの形（星か開いた画面か） */
export const getMainMode = (): MainWindowMode => mode;

/** 試験用：置き場とピン・書きかけを最初に戻す */
export function resetMainPlace(): void {
  orb = null; saved = undefined; displayId = 0; hidden = false; pinned = false; draft = false; behind = false; drag = null;
  agentState = 'on'; presentOnFull = null; reported = null; lastOrb = ''; mode = 'orb';
  for (const answer of [...partsAsks.values()]) answer(null);
}
