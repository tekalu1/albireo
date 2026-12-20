// 外のアプリの上に重ねる透明の窓（画面の一時ホワイトボード）。画面ごとの窓で次の 3 つを出す。
// - 要素の操作の光の枠（appMark。Pleiad desktop/computer-overlay.cjs と同じく、最後の操作から MARK_IDLE_MS で消す）
// - AI の書き込み（screen_annotate。8 色の鉛筆・枠・丸・矢印・下線・コメント）と指差し（mode: point。ゴーストのカーソルが滑って数拍で消える）
// - 人の描き足し（上の中央のパレットのえんぴつ・枠・コメント）。描くたびに画面を写して線を焼き込み、次の送信に添える（board-link.ts）
// 既定は下のアプリを操作できる（setIgnoreMouseEvents(true, forward)）。パレットに乗った間と描く間だけ入力を受ける。
// 窓は写しから外さない。OS の録画やブラウザーの画面共有に印を写すため、setContentProtection は付けない。
// その代わり AI の screenshot や人の絵の写しに印が写ることがあるが、録画でのちらつきを避けて受け入れる
// （AI は自分の印を知っている。人の線は同じ位置に重ねて焼き込む）。
import { BrowserWindow, desktopCapturer, globalShortcut, nativeImage, screen } from 'electron';
import type { BoardMode, OperateMark, ScreenBoard, ScreenColor, ScreenInk } from '@shared/computer';
import { INK_LIMIT, SCREEN_COLORS } from '@shared/computer';
import { screenDetail } from '@shared/screen-detail';
import { center, lookAt, markBox, union } from '@shared/screen-board';
import { logCrash } from '../crash-log';
import { handle, sendTo } from '../ipc/handle';
import { getMainWindow, getOrbBounds, setMainMode } from '../windows/main-window';
import { noteScreenAnnotated } from '../pointer-sync';
import { setClickThrough } from '../windows/mouse';
import { loadPage, secureWebPreferences } from '../windows/pages';
import type { Element } from './platform/types';
import { onDesktopDraftSent, pushDesktopDraft, type DesktopDraftPicture } from './board-link';
import { dipConverter, parseAnnotate, toBoardMarks, type Rect, type Shot } from './screen-marks';

/** 光の枠を最後の操作から消すまでの時間。Pleiad の desktop/computer-overlay.cjs の TIMING.idleMs と同じ */
const MARK_IDLE_MS = 6000;
/** 指差し（mode: point）を出しておく時間。ゴーストが滑り終えて数拍で消える */
const POINT_MS = 3600;
/** AI の書き込みを出している間、前のアプリ・窓が替わったかを見る間隔 */
const FOREGROUND_POLL_MS = 800;
/** 人の絵の画面の写しの長い辺の上限（添える絵を重くしない） */
const SHOT_EDGE = 1920;
/** 人が描いた絵の名前（送信に添える絵の名前） */
const PICTURE_NAME = 'screen-memo.png';
/** 一度に出しておく AI の印の数の上限（append を重ねても画面を埋めない） */
const AI_MARKS_LIMIT = 40;

export interface OverlayDeps {
  /** AI が見た最後の画面の撮影（screenshot の道具の 1 枚） */
  lastShot?: () => Shot | null;
  /** 前のアプリ・窓の見分け（Albireo 自身・分からないときは null） */
  foreground?: () => Promise<{ key: string; displayId: number } | null>;
  /** 画面の写し（overlay の窓も写る）。無ければ desktopCapturer */
  capture?: (display: Electron.Display) => Promise<Uint8Array | null>;
}

const emptyBoard = (): ScreenBoard => ({ ai: [], human: [], mode: 'pass', color: 'red', hidden: false, palette: false });
const toDip = dipConverter(process.platform, (p) => screen.screenToDipPoint(p));
const rectOf = (d: Electron.Display): Rect => ({ ...d.bounds });
const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
/** 画面から届いた人の書き込みだけを通す（形と色が壊れた IPC を落とす） */
function validInk(i: ScreenInk): boolean {
  if (!i || !SCREEN_COLORS.includes(i.c)) return false;
  if (i.t === 'line') return Array.isArray(i.pts) && i.pts.length > 0 && i.pts.every((p) => Array.isArray(p) && num(p[0]) && num(p[1]));
  if (i.t === 'rect') return num(i.x) && num(i.y) && num(i.w) && num(i.h);
  return i.t === 'comment' && num(i.x) && num(i.y) && typeof i.text === 'string';
}

/** desktopCapturer で 1 つの画面を写す（長い辺は SHOT_EDGE まで） */
async function captureDisplay(d: Electron.Display): Promise<Uint8Array | null> {
  const k = Math.min(d.scaleFactor, SHOT_EDGE / Math.max(d.size.width, d.size.height));
  const thumbnailSize = { width: Math.round(d.size.width * k), height: Math.round(d.size.height * k) };
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize });
  const src = sources.find((s) => s.display_id === String(d.id)) ?? (sources.length === 1 ? sources[0] : undefined);
  if (!src || src.thumbnail.isEmpty()) return null;
  return new Uint8Array(src.thumbnail.toPNG());
}

// 印を置くときだけ、AI が見た画面から余白を調べる。撮り直しはしない。
function detailOf(shot: Shot | null) {
  if (!shot?.jpeg?.length) return;
  try {
    const image = nativeImage.createFromBuffer(Buffer.from(shot.jpeg));
    if (!image.isEmpty()) {
      const { width, height } = image.getSize();
      return screenDetail(image.toBitmap(), width, height);
    }
  } catch { /* 読めなければ印と画面の端だけを避ける */ }
}

type TransientPoint = { x: number; y: number; w: number; h: number; label?: string };

/** 1 つの画面に重ねる窓と、その画面だけの書き込み・入力の状態 */
interface DisplayBoardState {
  display: Electron.Display;
  win?: BrowserWindow;
  ready?: Promise<void>;
  board: ScreenBoard;
  hover: boolean;
  pointing: boolean;
  /** 声の [[point:N]] で印を指している（focusAi。読み終える・止めるまで消さない） */
  speechPointing: boolean;
  marking: boolean;
  markTimer?: NodeJS.Timeout;
  pointTimer?: NodeJS.Timeout;
  /** 光の枠の順番（古い描きかけを捨てる） */
  sequence: number;
  /** 人の線の版（古い絵の焼き込みを捨てる） */
  inkSeq: number;
  /** 送信に添える絵の順番（複数の画面に下書きがあるとき、いちばん新しいものを添える） */
  draftOrder: number;
  /** ✖で消す直前の全部（元に戻すが開いている間だけ保つ。個別の削除のやり直しは画面側が持つ） */
  transientPoint?: TransientPoint;
  draft?: DesktopDraftPicture;
  closedSnapshot?: { board: ScreenBoard; point?: TransientPoint; draft?: DesktopDraftPicture };
  /** 画面の元に戻すが開いている（パレットを閉じても窓を畳まない） */
  undoOpen: boolean;
}

export class Overlay {
  /** display.id → その画面の状態。画面を替えても書き込みを捨てない */
  private readonly displays = new Map<number, DisplayBoardState>();
  /** 画面ごとに、描画後に初めて見えた外のアプリと最後に採用した問い合わせ番号を持つ。 */
  private readonly watches = new Map<DisplayBoardState, { key?: string; last: number }>();
  private pollSequence = 0;
  private fgTimer?: NodeJS.Timeout;
  /** 直近に触った画面 */
  private active?: DisplayBoardState;
  /** 直近に AI の印を書いた画面（[[point:N]] の指す先） */
  private aiState?: DisplayBoardState;
  /** いま声に合わせて指している画面（声の指差しは同時に 1 か所） */
  private focusState?: DisplayBoardState;
  private lookState?: DisplayBoardState;
  /** Esc を受けたい描画中の画面。globalShortcut は 1 つだけ登録し、焦点のある描画中の窓へ渡す */
  private readonly escStates = new Set<DisplayBoardState>();
  private escHeld = false;
  /** 新しい画面を開いたときに引き継ぐ、いちばん最近選んだ色 */
  private color: ScreenColor = 'red';
  private draftSequence = 0;
  /** いま送信の下書きに載せている絵（送り終えの通知で、どの画面の線を消すかを分かるようにする） */
  private publishedDraft: DesktopDraftPicture | null | undefined;
  private registered = false;
  private stopSent?: () => void;

  constructor(private readonly deps: OverlayDeps = {}) {}

  private stateFor(display: Electron.Display): DisplayBoardState {
    let state = this.displays.get(display.id);
    if (!state) {
      state = {
        display,
        board: { ...emptyBoard(), color: this.color },
        hover: false,
        pointing: false,
        speechPointing: false,
        marking: false,
        sequence: 0,
        inkSeq: 0,
        draftOrder: 0,
        undoOpen: false,
      };
      this.displays.set(display.id, state);
    } else state.display = display;
    return state;
  }

  private currentState(): DisplayBoardState {
    const first = this.displays.values().next().value as DisplayBoardState | undefined;
    return this.active ?? first ?? this.stateFor(screen.getPrimaryDisplay());
  }

  /** 窓から届いた IPC をその窓の画面に振り分ける（試験で event が無ければ直近に触った画面） */
  private eventState(event?: Electron.IpcMainInvokeEvent): DisplayBoardState {
    if (event) {
      for (const state of this.displays.values()) {
        if (state.win && !state.win.isDestroyed() && state.win.webContents === event.sender) return state;
      }
      throw new Error('Unknown overlay window');
    }
    return this.currentState();
  }

  // ---------- 窓 ----------
  /** 窓を対象の画面に置く（その画面に作っていなければ作る）。ほかの画面の窓・書き込みには触れない */
  private ensure(display: Electron.Display): Promise<void> {
    const state = this.stateFor(display);
    this.active = state;
    const bounds = rectOf(display);
    if (state.win && !state.win.isDestroyed()) {
      if (!sameRect(state.win.getBounds(), bounds)) state.win.setBounds(bounds);
      return state.ready ?? Promise.resolve();
    }
    const win = new BrowserWindow({
      ...bounds, show: false, transparent: true, frame: false, hasShadow: false,
      focusable: false, skipTaskbar: true, movable: false, resizable: false,
      webPreferences: secureWebPreferences(),
    });
    setClickThrough(win, true, true);
    win.setAlwaysOnTop(true, 'screen-saver');
    state.win = win;
    win.on('closed', () => {
      if (state.win === win) {
        state.win = undefined;
        state.ready = undefined;
        state.hover = false;
        this.releaseEsc(state);
        this.unwatch(state);
      }
    });
    const orb = getOrbBounds();
    state.ready = loadPage(win, 'overlay', {
      startX: String(orb.x + orb.width / 2 - bounds.x), startY: String(orb.y + orb.height / 2 - bounds.y),
    }).then(() => { if (!win.isDestroyed()) win.setBounds(bounds); });
    state.ready.catch(() => { if (!win.isDestroyed()) win.destroy(); });
    return state.ready;
  }

  private needed(state: DisplayBoardState) {
    const b = state.board;
    return state.marking || state.pointing || state.undoOpen || b.ai.length > 0 || b.human.length > 0 || b.mode !== 'pass';
  }

  /** 画面へ今の状態を送り、要らなくなったらその画面の窓を閉じる */
  private publish(state: DisplayBoardState) {
    const b = state.board;
    if (!b.ai.length) delete b.detail;
    b.palette = b.ai.some((m) => m.shape !== 'point') || b.human.length > 0 || b.mode !== 'pass';
    if (!b.palette) { state.hover = false; if (!state.undoOpen) b.hidden = false; }
    const win = state.win;
    if (!win || win.isDestroyed()) return;
    if (!this.needed(state)) {
      this.unwatch(state);
      win.destroy();
      return;
    }
    this.applyMouse(state);
    sendTo(win, 'computer:board', structuredClone(b));
    if (!win.isVisible()) win.showInactive();
    this.watchForeground(state);
  }

  /** 入力の受け方: 描く間は受けて焦点も取る（Esc で戻す）。パレットに乗った間は受ける。ほかは下のアプリへ通す */
  private applyMouse(state: DisplayBoardState) {
    const win = state.win;
    if (!win || win.isDestroyed()) return;
    if (state.board.mode !== 'pass') {
      setClickThrough(win, false);
      win.setFocusable(true);
      win.focus();
      this.holdEsc(state);
      return;
    }
    this.releaseEsc(state);
    setClickThrough(win, !state.hover, true);
    win.setFocusable(false);
  }
  private holdEsc(state: DisplayBoardState) {
    this.escStates.add(state);
    if (this.escHeld) return;
    // 選んでいる書き込みがあるかは画面側だけが知っている。Esc は画面へ渡し、選びが無ければ画面が pass に戻す
    try {
      this.escHeld = globalShortcut.register('Escape', () => {
        const targets = [...this.escStates];
        const target = targets.find((s) => s.win?.isFocused()) ?? targets.at(-1);
        const win = target?.win;
        if (win && !win.isDestroyed()) sendTo(win, 'computer:boardEscape', null);
      });
    } catch { this.escHeld = false; }
  }
  private releaseEsc(state: DisplayBoardState) {
    this.escStates.delete(state);
    if (!this.escHeld || this.escStates.size) return;
    this.escHeld = false;
    try { globalShortcut.unregister('Escape'); } catch { /* 解除済み */ }
  }

  // ---------- 前のアプリの見張り ----------
  private unwatch(state: DisplayBoardState) {
    this.watches.delete(state);
    if (this.watches.size) return;
    clearInterval(this.fgTimer);
    this.fgTimer = undefined;
  }

  /** 前面の問い合わせは全画面で共有し、描き直し前の応答や遅れて届いた古い応答は捨てる。 */
  private async pollForeground(initial?: DisplayBoardState) {
    const seq = ++this.pollSequence;
    const now = await this.deps.foreground!().catch(() => null);
    if (!now || (initial && initial.display.id !== now.displayId)) return;
    const state = this.displays.get(now.displayId);
    if (!state) return;
    const watch = this.watches.get(state);
    if (!watch || seq <= watch.last) return;
    watch.last = seq;
    if (watch.key === undefined) watch.key = now.key;
    else if (watch.key !== now.key) this.clearAiState(state, 'foreground-change');
  }

  private watchForeground(state: DisplayBoardState) {
    if (!this.deps.foreground) return;
    if ((!state.board.ai.length && !state.pointing) || state.board.mode !== 'pass') {
      this.unwatch(state);
      return;
    }
    if (this.watches.has(state)) return;
    this.watches.set(state, { last: this.pollSequence });
    this.fgTimer ??= setInterval(() => { void this.pollForeground(); }, FOREGROUND_POLL_MS);
    void this.pollForeground(state);
  }

  // ---------- 目 ----------
  /** 星（キャラ）の目を、印の真ん中へ向ける。null で正面 */
  private look(box: { x: number; y: number; w: number; h: number } | null, state: DisplayBoardState) {
    const main = getMainWindow();
    if (!main || main.isDestroyed()) return;
    if (!box) {
      if (this.lookState !== state) return;
      this.lookState = undefined;
      sendTo(main, 'computer:look', null);
      return;
    }
    this.lookState = state;
    const c = center(box), orb = getOrbBounds();
    const from = { x: orb.x + orb.width / 2, y: orb.y + orb.height / 2 };
    sendTo(main, 'computer:look', lookAt({ x: c.x + state.display.bounds.x, y: c.y + state.display.bounds.y }, from));
  }

  // ---------- 要素の光の枠 ----------
  /** 要素で直接押す・入れるときに、その要素を光の枠で示す */
  readonly appMark = (item: Element) => this.draw({ layer: 'element', rect: item.rect, label: item.name });

  private draw(mark: OperateMark) {
    if (!mark.rect) return;
    const { x, y, w, h } = mark.rect;
    const p0 = toDip({ x, y }), p1 = toDip({ x: x + w, y: y + h });
    const r = { x: p0.x, y: p0.y, width: p1.x - p0.x, height: p1.y - p0.y };
    const display = screen.getDisplayMatching(r);
    const state = this.stateFor(display);
    const seq = ++state.sequence;
    clearTimeout(state.markTimer);
    state.marking = true;
    void this.ensure(display).then(() => {
      const win = state.win;
      if (seq !== state.sequence || !win || win.isDestroyed()) return;
      const b = display.bounds;
      sendTo(win, 'computer:mark', { ...mark, rect: { x: r.x - b.x, y: r.y - b.y, w: r.width, h: r.height } });
      this.publish(state);
      state.markTimer = setTimeout(() => this.endMark(state), MARK_IDLE_MS);
    }).catch(() => { state.marking = false; });
  }
  private endMark(state: DisplayBoardState) {
    clearTimeout(state.markTimer);
    if (!state.marking) return;
    state.marking = false;
    const win = state.win;
    if (win && !win.isDestroyed()) sendTo(win, 'computer:mark', null);
    this.publish(state);
  }

  // ---------- AI の書き込み ----------
  /** 対象の画面: 直前の screenshot の画面。無ければ主の画面 */
  private target(): { display: Electron.Display; shot: Shot | null } {
    const shot = this.deps.lastShot?.() ?? null;
    if (shot) {
      const mid = toDip({ x: shot.origin.x + shot.width / shot.scale / 2, y: shot.origin.y + shot.height / shot.scale / 2 });
      return { display: screen.getDisplayNearestPoint({ x: Math.round(mid.x), y: Math.round(mid.y) }), shot };
    }
    return { display: screen.getPrimaryDisplay(), shot: null };
  }

  /** screen_annotate の本体。返すのは AI への短い報告 */
  async annotate(args: Record<string, unknown>): Promise<string> {
    const { mode, marks } = parseAnnotate(args);
    const { display, shot } = this.target();
    const local = toBoardMarks(marks, { bounds: rectOf(display), shot, toDip });
    const state = this.stateFor(display);
    await this.ensure(display);
    const box = union(local.map(markBox));
    if (mode === 'point') {
      const target = box ?? { x: local[0]!.x, y: local[0]!.y, w: 0, h: 0 };
      this.point(state, target, local.find((m) => m.label)?.label);
      return `Pointed at ${Math.round(target.x)},${Math.round(target.y)} on the target display (fades by itself).`;
    }
    if (this.focusState && this.focusState !== state) this.endSpeech(this.focusState, 'display-switch');
    this.unwatch(state);
    const previous = state.board.ai.length;
    state.board.ai = mode === 'append' ? [...state.board.ai, ...local].slice(-AI_MARKS_LIMIT) : local;
    // 描き足すときは、直前の印まで写った画像で余白を判定し直さない。
    if (mode !== 'append' || !state.board.detail) state.board.detail = detailOf(shot);
    this.logRemoval(state, mode === 'append' ? 'append-limit' : 'replace', previous + local.length - state.board.ai.length);
    if (mode !== 'append') state.board.activeIndex = null;
    state.board.hidden = false;
    this.aiState = state;
    noteScreenAnnotated();
    this.publish(state);
    this.look(union(state.board.ai.map(markBox)), state);
    return `Drew ${local.length} mark(s); ${state.board.ai.length} shown on this display. Other displays keep their marks. Scrolling or switching apps clears this display; screen_clear clears all displays.`;
  }

  /** 声の指差しを外す（指しただけの point の印しか無ければ書き込みも閉じる） */
  private endSpeech(state: DisplayBoardState, reason = 'speech-end') {
    if (!state.speechPointing && state.board.activeIndex == null) return;
    state.board.activeIndex = null;
    state.speechPointing = false;
    state.transientPoint = undefined;
    state.pointing = false;
    const win = state.win;
    if (win && !win.isDestroyed()) sendTo(win, 'computer:point', null);
    if (state.board.ai.length && state.board.ai.every((m) => m.shape === 'point')) {
      this.logRemoval(state, reason);
      state.board.ai = [];
    }
    if (this.focusState === state) this.focusState = undefined;
    this.publish(state);
    this.look(null, state);
  }

  /**
   * 声の [[point:N]] に合わせて N 番目の印を指す（1 始まり）。ほかの印を薄くし、ゴーストの矢印と光の枠を滑らせ、星の目線も向ける。
   * null・範囲の外で解く。指した間は消さない（解くのは読み終え・停止）
   */
  focusAi(index: number | null, preferred?: DisplayBoardState) {
    const state = preferred ?? (index === null ? this.focusState ?? this.aiState : this.aiState) ?? this.active;
    if (!state) return;
    const ai = state.board.ai;
    const win = state.win;
    if (index !== null && Number.isInteger(index) && index >= 1 && index <= ai.length) {
      if (this.focusState && this.focusState !== state) this.endSpeech(this.focusState, 'display-switch');
      clearTimeout(state.pointTimer);
      const targetMark = ai[index - 1]!;
      const box = markBox(targetMark);
      state.board.activeIndex = index;
      state.transientPoint = undefined;
      state.speechPointing = true;
      state.pointing = true;
      this.focusState = state;
      if (win && !win.isDestroyed()) sendTo(win, 'computer:point', { ...box, bare: true, spot: targetMark.shape === 'point' });
      this.publish(state);
      this.look(box, state);
      return;
    }
    this.endSpeech(state);
  }

  private point(state: DisplayBoardState, box: { x: number; y: number; w: number; h: number }, label?: string) {
    clearTimeout(state.pointTimer);
    state.transientPoint = { ...box, label };
    state.pointing = true;
    const win = state.win;
    if (win && !win.isDestroyed()) sendTo(win, 'computer:point', { ...box, ...(label ? { label } : {}) });
    this.publish(state);
    this.look(box, state);
    state.pointTimer = setTimeout(() => this.endPoint(state), POINT_MS);
  }
  private endPoint(state: DisplayBoardState) {
    clearTimeout(state.pointTimer);
    state.board.activeIndex = null;
    state.speechPointing = false;
    if (this.focusState === state) this.focusState = undefined;
    if (!state.pointing) return;
    state.transientPoint = undefined;
    state.pointing = false;
    const win = state.win;
    if (win && !win.isDestroyed()) sendTo(win, 'computer:point', null);
    if (!state.board.ai.length) this.look(null, state);
    this.publish(state);
  }

  private logRemoval(state: DisplayBoardState, reason: string, count = state.board.ai.length) {
    if (count > 0) logCrash('overlay.clear', `reason=${reason} count=${count} display=${state.display.id}`);
  }

  private clearAiState(state: DisplayBoardState, reason: string) {
    this.logRemoval(state, reason);
    const had = state.board.ai.length > 0 || state.pointing;
    state.board.ai = [];
    this.endPoint(state);
    if (had) this.look(null, state);
    this.publish(state);
  }

  /** 直前の screenshot の画面の AI の書き込みと指差しを消す（その画面でスクロールしたとき） */
  clearAiTarget() {
    const state = this.displays.get(this.target().display.id);
    if (state) this.clearAiState(state, 'scroll');
  }

  /** 全部の画面の AI の書き込みと指差しを消す（screen_clear） */
  clearAi() {
    for (const state of [...this.displays.values()]) this.clearAiState(state, 'screen_clear');
  }

  // ---------- 人の描き足し ----------
  /** 人が自分から描き始める（パネルの「画面に描き込む」）。星のいる画面に窓を置き、描くモードでパレットを開く */
  async openBoard(mode: BoardMode = 'pencil') {
    const orb = getOrbBounds();
    const display = screen.getDisplayNearestPoint({ x: Math.round(orb.x + orb.width / 2), y: Math.round(orb.y + orb.height / 2) });
    const state = this.stateFor(display);
    await this.ensure(display);
    this.setMode(mode, state);
  }
  setMode(mode: BoardMode, state: DisplayBoardState = this.currentState()) {
    state.board.mode = mode;
    this.active = state;
    if (mode !== 'pass') state.board.hidden = false;
    this.publish(state);
  }
  /** 人の線を消す（送ったあと・消去）。添える絵も取り下げる */
  clearHuman(withdraw = true, state: DisplayBoardState = this.currentState()) {
    if (!state.board.human.length) return;
    state.draft = undefined;
    state.board.human = [];
    state.inkSeq++;
    if (withdraw) this.syncDraft(true);
    this.publish(state);
  }
  /** ✖ 閉じる: その画面の AI と人の書き込みを全部消してパレットを閉じる。元に戻すが開いている間だけ、直前の全部を保つ */
  clearAll(state: DisplayBoardState = this.currentState()) {
    const had = state.board.ai.length > 0 || state.board.human.length > 0 || state.pointing;
    state.closedSnapshot = had ? { board: structuredClone(state.board), point: state.transientPoint, draft: state.draft } : undefined;
    state.undoOpen = had;
    state.board.mode = 'pass';
    state.board.hidden = false;
    this.clearHuman(true, state);
    this.clearAiState(state, 'close');
    return had;
  }

  private async restoreClosed(state: DisplayBoardState) {
    const snap = state.closedSnapshot;
    state.closedSnapshot = undefined;
    state.undoOpen = false;
    if (!snap) return null;
    state.board = snap.board;
    this.active = state;
    if (snap.point) this.point(state, snap.point, snap.point.label);
    else if (state.board.activeIndex != null) this.focusAi(state.board.activeIndex, state);
    else this.look(union(state.board.ai.map(markBox)), state);
    // 完成した下書きがあれば、閉じた後の別の画面を写さず同じ絵を添える。
    if (snap.draft) {
      state.draft = snap.draft;
      state.draftOrder = ++this.draftSequence;
      this.syncDraft();
    } else if (state.board.human.length) {
      const human = state.board.human;
      return { ...await this.ink(human, state), human };
    }
    this.publish(state);
    return null;
  }

  /** 送信に添える画面メモは 1 枚なので、完成している下書きのうちいちばん新しい画面のものを載せる */
  private syncDraft(forceNull = false) {
    let best: DisplayBoardState | undefined;
    for (const state of this.displays.values()) {
      if (!state.draft || !state.board.human.length) continue;
      if (!best || state.draftOrder > best.draftOrder) best = state;
    }
    const next = best?.draft ?? null;
    if (next) {
      if (next !== this.publishedDraft) {
        this.publishedDraft = next;
        pushDesktopDraft(next);
      }
      return;
    }
    const had = this.publishedDraft != null;
    this.publishedDraft = null;
    if (had || forceNull) pushDesktopDraft(null);
  }

  /** 人が線を 1 本描き終えた。画面を写して返す（画面が線を焼き込んで boardPicture で戻す） */
  private async ink(human: ScreenInk[], state: DisplayBoardState): Promise<{ seq: number; shot: Uint8Array | null }> {
    state.draft = undefined;
    state.board.human = human.filter(validInk).slice(-INK_LIMIT);
    const seq = ++state.inkSeq;
    if (state.board.human.length) state.draftOrder = ++this.draftSequence;
    this.publish(state);
    this.syncDraft(!state.board.human.length);
    if (!state.board.human.length) return { seq, shot: null };
    const shot = await (this.deps.capture ?? captureDisplay)(state.display).catch((error) => { console.warn('[overlay] capture failed:', error); return null; });
    return { seq, shot };
  }
  private picture(req: { seq: number; png: Uint8Array; thumb?: Uint8Array }, state: DisplayBoardState) {
    if (req.seq !== state.inkSeq || !state.board.human.length) return;
    const comments = state.board.human.flatMap((i) => i.t === 'comment' && i.text.trim() ? [i.text.trim()] : []);
    state.draft = { name: PICTURE_NAME, png: new Uint8Array(req.png), ...(req.thumb ? { thumb: new Uint8Array(req.thumb) } : {}), ...(comments.length ? { comments } : {}) };
    this.syncDraft();
  }

  /** 画面からの口（パレット・描いた線・焼き込んだ絵）。registerComputer で 1 回呼ぶ */
  register() {
    if (this.registered) return;
    this.registered = true;
    handle('computer:boardHover', ({ over }, event) => {
      const state = this.eventState(event);
      state.hover = over && (state.board.palette || state.undoOpen);
      this.applyMouse(state);
    });
    handle('computer:boardSet', ({ mode, color, hidden }, event) => {
      const state = this.eventState(event);
      this.active = state;
      if (color && SCREEN_COLORS.includes(color)) {
        this.color = color as ScreenColor;
        state.board.color = this.color;
      }
      if (typeof hidden === 'boolean') state.board.hidden = hidden;
      if (mode === 'pass' || mode === 'pencil' || mode === 'rect' || mode === 'comment') this.setMode(mode, state);
      else this.publish(state);
    });
    handle('computer:boardOpen', (req) => {
      const mode = req?.mode;
      return this.openBoard(mode === 'pass' || mode === 'pencil' || mode === 'rect' || mode === 'comment' ? mode : 'pencil');
    });
    handle('computer:boardClear', (_req, event) => this.clearAll(this.eventState(event)));
    handle('computer:boardUndoState', ({ open }, event) => {
      const state = this.eventState(event);
      state.undoOpen = open;
      if (!open) {
        state.closedSnapshot = undefined;
        this.publish(state);
      }
    });
    handle('computer:boardRestore', (_req, event) => this.restoreClosed(this.eventState(event)));
    handle('computer:boardInk', ({ human }, event) => this.ink(Array.isArray(human) ? human : [], this.eventState(event)));
    handle('computer:boardPicture', (req, event) => this.picture(req, this.eventState(event)));
    handle('computer:boardSend', (_req, event) => {
      // 送るのは Albireo の入力欄から（声でも送れる）。描くのをやめて、星の横の入力欄を開いて焦点を移す
      const state = this.eventState(event);
      if (state.board.human.length) {
        state.draftOrder = ++this.draftSequence;
        this.syncDraft();
      }
      this.setMode('pass', state);
      setMainMode('compose');
    });
    this.stopSent = onDesktopDraftSent(() => {
      const sent = this.publishedDraft;
      const owner = [...this.displays.values()].find((state) => state.draft && state.draft === sent);
      if (owner) {
        owner.undoOpen = false;
        this.clearHuman(false, owner);
        this.publish(owner);
      }
      // 送った絵は content 側がもう持っていない。null を改めて押さず、ほかの画面の下書きがあればそれを次に載せる
      this.publishedDraft = null;
      this.syncDraft();
    });
  }

  private snapshot(state: DisplayBoardState) {
    const win = state.win && !state.win.isDestroyed() ? state.win : undefined;
    return {
      board: structuredClone(state.board),
      visible: Boolean(win?.isVisible()),
      bounds: win?.getBounds() ?? null,
      pointing: state.pointing,
      speechPointing: state.speechPointing,
      mouse: state.board.mode !== 'pass' ? 'draw' : state.hover ? 'hover' : 'pass',
    } as const;
  }

  /** 試験と E2E 用の今の状態（displayId を渡すとその画面。省くと直近に触った画面） */
  state(displayId?: number) {
    const state = displayId === undefined
      ? this.active ?? this.displays.values().next().value as DisplayBoardState | undefined
      : this.displays.get(displayId);
    if (!state) {
      return {
        board: emptyBoard(), visible: false, bounds: null, pointing: false, speechPointing: false, mouse: 'pass',
      } as const;
    }
    return this.snapshot(state);
  }

  /** ■ 止める: 全部の画面で AI の書き込み・指差し・光の枠を消し、描くのもやめる。人の線（送る前の下書き）は残す */
  clear() {
    for (const state of [...this.displays.values()]) {
      ++state.sequence;
      state.board.mode = 'pass';
      this.endMark(state);
      this.clearAiState(state, 'stop');
    }
  }

  dispose() {
    this.stopSent?.();
    this.watches.clear();
    clearInterval(this.fgTimer);
    this.fgTimer = undefined;
    for (const state of this.displays.values()) {
      this.logRemoval(state, 'dispose');
      clearTimeout(state.markTimer);
      clearTimeout(state.pointTimer);
      this.releaseEsc(state);
      state.win?.destroy();
    }
    this.displays.clear();
    this.active = undefined;
    this.lookState = undefined;
    this.aiState = undefined;
    this.focusState = undefined;
  }
}
