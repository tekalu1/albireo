// 外のアプリの上に重ねる透明の窓（画面の一時ホワイトボード）。1 つの窓で次の 3 つを出す。
// - 要素の操作の光の枠（appMark。Pleiad desktop/computer-overlay.cjs と同じく、最後の操作から MARK_IDLE_MS で消す）
// - AI の書き込み（screen_annotate。8 色の鉛筆・枠・丸・矢印・下線・コメント）と指差し（mode: point。ゴーストのカーソルが滑って数拍で消える）
// - 人の描き足し（上の中央のパレットのえんぴつ・枠・コメント）。描くたびに画面を写して線を焼き込み、次の送信に添える（board-link.ts）
// 既定は下のアプリを操作できる（setIgnoreMouseEvents(true, forward)）。パレットに乗った間と描く間だけ入力を受ける。
// 窓は setContentProtection で写しから外す（AI の screenshot と人の絵の写しに、この窓が重ならない）。
import { BrowserWindow, desktopCapturer, globalShortcut, screen } from 'electron';
import type { BoardMode, OperateMark, ScreenBoard, ScreenColor, ScreenInk } from '@shared/computer';
import { INK_LIMIT, SCREEN_COLORS } from '@shared/computer';
import { center, lookAt, markBox, union } from '@shared/screen-board';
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
  foreground?: () => Promise<string | null>;
  /** 画面の写し（overlay の窓は写らない）。無ければ desktopCapturer */
  capture?: (display: Electron.Display) => Promise<Uint8Array | null>;
}

const emptyBoard = (): ScreenBoard => ({ ai: [], human: [], mode: 'pass', color: 'red', hidden: false, palette: false });
const toDip = dipConverter(process.platform, (p) => screen.screenToDipPoint(p));
const rectOf = (d: Electron.Display): Rect => ({ ...d.bounds });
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

export class Overlay {
  private win?: BrowserWindow;
  private ready?: Promise<void>;
  private display?: Electron.Display;
  private board: ScreenBoard = emptyBoard();
  private hover = false;
  private pointing = false;
  /** 声の [[point:N]] で印を指している（focusAi。読み終える・止めるまで消さない） */
  private speechPointing = false;
  private marking = false;
  private escHeld = false;
  private markTimer?: NodeJS.Timeout;
  private pointTimer?: NodeJS.Timeout;
  private fgTimer?: NodeJS.Timeout;
  /** AI の書き込みを出したときの前のアプリ（Albireo 自身のうちは決めず、最初に見えた外のアプリ） */
  private fgBase: string | null = null;
  /** 光の枠の順番（古い描きかけを捨てる） */
  private sequence = 0;
  /** 人の線の版（古い絵の焼き込みを捨てる） */
  private inkSeq = 0;
  /** ✖で消す直前の全部（元に戻すが開いている間だけ保つ。個別の削除のやり直しは画面側が持つ） */
  private transientPoint?: { x: number; y: number; w: number; h: number; label?: string };
  private draft?: DesktopDraftPicture;
  private closedSnapshot?: { board: ScreenBoard; point?: Overlay['transientPoint']; draft?: DesktopDraftPicture };
  /** 画面の元に戻すが開いている（パレットを閉じても窓を畳まない） */
  private undoOpen = false;
  private registered = false;
  private stopSent?: () => void;

  constructor(private readonly deps: OverlayDeps = {}) {}

  // ---------- 窓 ----------
  /** 窓を対象の画面に置く（作っていなければ作る） */
  private ensure(display: Electron.Display): Promise<void> {
    const bounds = rectOf(display);
    if (this.win && !this.win.isDestroyed()) {
      if (this.display?.id !== display.id) {
        // 画面が替わったら、前の画面の書き込みは捨てる（座標は画面ごと）
        if (this.board.human.length) pushDesktopDraft(null);
        this.closedSnapshot = undefined;
        this.undoOpen = false;
        this.draft = undefined;
        this.inkSeq++;
        this.board = { ...emptyBoard(), color: this.board.color };
        this.win.setBounds(bounds);
      }
      this.display = display;
      return this.ready ?? Promise.resolve();
    }
    this.display = display;
    const win = new BrowserWindow({
      ...bounds, show: false, transparent: true, frame: false, hasShadow: false,
      focusable: false, skipTaskbar: true, movable: false, resizable: false,
      webPreferences: secureWebPreferences(),
    });
    win.setContentProtection(true);
    setClickThrough(win, true, true);
    win.setAlwaysOnTop(true, 'screen-saver');
    this.win = win;
    win.on('closed', () => { if (this.win === win) { this.win = undefined; this.ready = undefined; this.releaseEsc(); } });
    const orb = getOrbBounds();
    this.ready = loadPage(win, 'overlay', {
      startX: String(orb.x + orb.width / 2 - bounds.x), startY: String(orb.y + orb.height / 2 - bounds.y),
    }).then(() => { if (!win.isDestroyed()) win.setBounds(bounds); });
    this.ready.catch(() => { if (!win.isDestroyed()) win.destroy(); });
    return this.ready;
  }

  private needed() {
    const b = this.board;
    return this.marking || this.pointing || this.undoOpen || b.ai.length > 0 || b.human.length > 0 || b.mode !== 'pass';
  }

  /** 画面へ今の状態を送り、要らなくなったら窓を閉じる */
  private publish() {
    const b = this.board;
    b.palette = b.ai.some((m) => m.shape !== 'point') || b.human.length > 0 || b.mode !== 'pass';
    if (!b.palette) { this.hover = false; if (!this.undoOpen) b.hidden = false; }
    const win = this.win;
    if (!win || win.isDestroyed()) return;
    if (!this.needed()) { win.destroy(); return; }
    this.applyMouse();
    sendTo(win, 'computer:board', structuredClone(b));
    if (!win.isVisible()) win.showInactive();
    this.watchForeground();
  }

  /** 入力の受け方: 描く間は受けて焦点も取る（Esc で戻す）。パレットに乗った間は受ける。ほかは下のアプリへ通す */
  private applyMouse() {
    const win = this.win;
    if (!win || win.isDestroyed()) return;
    if (this.board.mode !== 'pass') {
      setClickThrough(win, false);
      win.setFocusable(true);
      win.focus();
      this.holdEsc();
      return;
    }
    this.releaseEsc();
    setClickThrough(win, !this.hover, true);
    win.setFocusable(false);
  }
  private holdEsc() {
    if (this.escHeld) return;
    // 選んでいる書き込みがあるかは画面側だけが知っている。Esc は画面へ渡し、選びが無ければ画面が pass に戻す
    try {
      this.escHeld = globalShortcut.register('Escape', () => {
        const win = this.win;
        if (win && !win.isDestroyed()) sendTo(win, 'computer:boardEscape', null);
      });
    } catch { this.escHeld = false; }
  }
  private releaseEsc() {
    if (!this.escHeld) return;
    this.escHeld = false;
    try { globalShortcut.unregister('Escape'); } catch { /* 解除済み */ }
  }

  // ---------- 前のアプリの見張り ----------
  /** AI の書き込みを出していて、人が描いていない間だけ見る。替わったら AI の書き込みを消す */
  private watchForeground() {
    const active = (this.board.ai.length > 0 || this.pointing) && this.board.mode === 'pass' && Boolean(this.deps.foreground);
    if (!active) { clearInterval(this.fgTimer); this.fgTimer = undefined; this.fgBase = null; return; }
    if (this.fgTimer) return;
    const tick = async () => {
      const now = await this.deps.foreground!().catch(() => null);
      if (!this.fgTimer || now === null) return;
      if (this.fgBase === null) { this.fgBase = now; return; }
      if (now !== this.fgBase) this.clearAi();
    };
    this.fgTimer = setInterval(() => { void tick(); }, FOREGROUND_POLL_MS);
    void tick();
  }

  // ---------- 目 ----------
  /** 星（キャラ）の目を、印の真ん中へ向ける。null で正面 */
  private look(box: { x: number; y: number; w: number; h: number } | null) {
    const main = getMainWindow();
    if (!main || main.isDestroyed()) return;
    if (!box || !this.display) { sendTo(main, 'computer:look', null); return; }
    const c = center(box), orb = getOrbBounds();
    const from = { x: orb.x + orb.width / 2, y: orb.y + orb.height / 2 };
    sendTo(main, 'computer:look', lookAt({ x: c.x + this.display.bounds.x, y: c.y + this.display.bounds.y }, from));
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
    const seq = ++this.sequence;
    clearTimeout(this.markTimer);
    this.marking = true;
    void this.ensure(display).then(() => {
      const win = this.win;
      if (seq !== this.sequence || !win || win.isDestroyed()) return;
      const b = display.bounds;
      sendTo(win, 'computer:mark', { ...mark, rect: { x: r.x - b.x, y: r.y - b.y, w: r.width, h: r.height } });
      this.publish();
      this.markTimer = setTimeout(() => this.endMark(), MARK_IDLE_MS);
    }).catch(() => { this.marking = false; });
  }
  private endMark() {
    clearTimeout(this.markTimer);
    if (!this.marking) return;
    this.marking = false;
    const win = this.win;
    if (win && !win.isDestroyed()) sendTo(win, 'computer:mark', null);
    this.publish();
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
    await this.ensure(display);
    const box = union(local.map(markBox));
    if (mode === 'point') {
      const target = box ?? { x: local[0]!.x, y: local[0]!.y, w: 0, h: 0 };
      this.point(target, local.find((m) => m.label)?.label);
      return `Pointed at ${Math.round(target.x)},${Math.round(target.y)} on display ${display.id} (fades by itself).`;
    }
    this.board.ai = mode === 'append' ? [...this.board.ai, ...local].slice(-AI_MARKS_LIMIT) : local;
    if (mode !== 'append') this.board.activeIndex = null;
    this.board.hidden = false;
    noteScreenAnnotated();
    this.publish();
    this.look(union(this.board.ai.map(markBox)));
    return `Drew ${local.length} mark(s); ${this.board.ai.length} shown on the screen. They stay until screen_clear, scrolling, or the person switches apps.`;
  }

  /**
   * 声の [[point:N]] に合わせて N 番目の印を指す（1 始まり）。ほかの印を薄くし、ゴーストの矢印と光の枠を滑らせ、星の目線も向ける。
   * null・範囲の外で解く（指しただけの point の印しか無ければ書き込みも閉じる）。指した間は消さない（解くのは読み終え・停止）
   */
  focusAi(index: number | null) {
    const ai = this.board.ai;
    const win = this.win;
    if (index !== null && Number.isInteger(index) && index >= 1 && index <= ai.length) {
      clearTimeout(this.pointTimer);
      const targetMark = ai[index - 1]!;
      const box = markBox(targetMark);
      this.board.activeIndex = index;
      this.transientPoint = undefined;
      this.speechPointing = true;
      this.pointing = true;
      if (win && !win.isDestroyed()) sendTo(win, 'computer:point', { ...box, bare: true, spot: targetMark.shape === 'point' });
      this.publish();
      this.look(box);
      return;
    }
    if (!this.speechPointing && this.board.activeIndex == null) return;
    this.board.activeIndex = null;
    this.speechPointing = false;
    this.transientPoint = undefined;
    this.pointing = false;
    if (win && !win.isDestroyed()) sendTo(win, 'computer:point', null);
    if (ai.length && ai.every((m) => m.shape === 'point')) this.board.ai = [];
    this.publish();
    this.look(null);
  }

  private point(box: { x: number; y: number; w: number; h: number }, label?: string) {
    clearTimeout(this.pointTimer);
    this.transientPoint = { ...box, label };
    this.pointing = true;
    const win = this.win;
    if (win && !win.isDestroyed()) sendTo(win, 'computer:point', { ...box, ...(label ? { label } : {}) });
    this.publish();
    this.look(box);
    this.pointTimer = setTimeout(() => this.endPoint(), POINT_MS);
  }
  private endPoint() {
    clearTimeout(this.pointTimer);
    this.board.activeIndex = null;
    this.speechPointing = false;
    if (!this.pointing) return;
    this.transientPoint = undefined;
    this.pointing = false;
    const win = this.win;
    if (win && !win.isDestroyed()) sendTo(win, 'computer:point', null);
    if (!this.board.ai.length) this.look(null);
    this.publish();
  }

  /** AI の書き込みと指差しを消す（screen_clear・スクロール・前のアプリが替わったとき） */
  clearAi() {
    const had = this.board.ai.length > 0 || this.pointing;
    this.board.ai = [];
    this.endPoint();
    if (had) this.look(null);
    this.publish();
  }

  // ---------- 人の描き足し ----------
  /** 人が自分から描き始める（パネルの「画面に描き込む」）。星のいる画面に窓を置き、描くモードでパレットを開く */
  async openBoard(mode: BoardMode = 'pencil') {
    const orb = getOrbBounds();
    const display = screen.getDisplayNearestPoint({ x: Math.round(orb.x + orb.width / 2), y: Math.round(orb.y + orb.height / 2) });
    await this.ensure(display);
    this.setMode(mode);
  }
  setMode(mode: BoardMode) {
    this.board.mode = mode;
    if (mode !== 'pass') this.board.hidden = false;
    this.publish();
  }
  /** 人の線を消す（送ったあと・消去）。添える絵も取り下げる */
  clearHuman(withdraw = true) {
    if (!this.board.human.length) return;
    this.draft = undefined;
    this.board.human = [];
    this.inkSeq++;
    if (withdraw) pushDesktopDraft(null);
    this.publish();
  }
  /** ✖ 閉じる: AI と人の書き込みを全部消してパレットを閉じる。元に戻すが開いている間だけ、直前の全部を保つ */
  clearAll() {
    const had = this.board.ai.length > 0 || this.board.human.length > 0 || this.pointing;
    this.closedSnapshot = had ? { board: structuredClone(this.board), point: this.transientPoint, draft: this.draft } : undefined;
    this.undoOpen = had;
    this.board.mode = 'pass';
    this.board.hidden = false;
    this.clearHuman();
    this.clearAi();
    return had;
  }

  private async restoreClosed() {
    const snap = this.closedSnapshot;
    this.closedSnapshot = undefined;
    this.undoOpen = false;
    if (!snap) return null;
    this.board = snap.board;
    if (snap.point) this.point(snap.point, snap.point.label);
    else if (this.board.activeIndex != null) this.focusAi(this.board.activeIndex);
    else this.look(union(this.board.ai.map(markBox)));
    // 完成した下書きがあれば、閉じた後の別の画面を写さず同じ絵を添える。
    if (snap.draft) {
      this.draft = snap.draft;
      pushDesktopDraft(snap.draft);
    } else if (this.board.human.length) {
      const human = this.board.human;
      return { ...await this.ink(human), human };
    }
    this.publish();
    return null;
  }

  /** 人が線を 1 本描き終えた。画面を写して返す（画面が線を焼き込んで boardPicture で戻す） */
  private async ink(human: ScreenInk[]): Promise<{ seq: number; shot: Uint8Array | null }> {
    if (this.draft && human.length) pushDesktopDraft(null);
    this.draft = undefined;
    this.board.human = human.filter(validInk).slice(-INK_LIMIT);
    const seq = ++this.inkSeq;
    this.publish();
    if (!this.board.human.length) { pushDesktopDraft(null); return { seq, shot: null }; }
    const display = this.display;
    if (!display) return { seq, shot: null };
    const shot = await (this.deps.capture ?? captureDisplay)(display).catch((error) => { console.warn('[overlay] capture failed:', error); return null; });
    return { seq, shot };
  }
  private picture(req: { seq: number; png: Uint8Array; thumb?: Uint8Array }) {
    if (req.seq !== this.inkSeq || !this.board.human.length) return;
    const comments = this.board.human.flatMap((i) => i.t === 'comment' && i.text.trim() ? [i.text.trim()] : []);
    this.draft = { name: PICTURE_NAME, png: new Uint8Array(req.png), ...(req.thumb ? { thumb: new Uint8Array(req.thumb) } : {}), ...(comments.length ? { comments } : {}) };
    pushDesktopDraft(this.draft);
  }

  /** 画面からの口（パレット・描いた線・焼き込んだ絵）。registerComputer で 1 回呼ぶ */
  register() {
    if (this.registered) return;
    this.registered = true;
    handle('computer:boardHover', ({ over }) => {
      this.hover = over && (this.board.palette || this.undoOpen);
      this.applyMouse();
    });
    handle('computer:boardSet', ({ mode, color, hidden }) => {
      if (color && SCREEN_COLORS.includes(color)) this.board.color = color as ScreenColor;
      if (typeof hidden === 'boolean') this.board.hidden = hidden;
      if (mode === 'pass' || mode === 'pencil' || mode === 'rect' || mode === 'comment') this.setMode(mode);
      else this.publish();
    });
    handle('computer:boardOpen', (req) => {
      const mode = req?.mode;
      return this.openBoard(mode === 'pass' || mode === 'pencil' || mode === 'rect' || mode === 'comment' ? mode : 'pencil');
    });
    handle('computer:boardClear', () => this.clearAll());
    handle('computer:boardUndoState', ({ open }) => {
      this.undoOpen = open;
      if (!open) {
        this.closedSnapshot = undefined;
        this.publish();
      }
    });
    handle('computer:boardRestore', () => this.restoreClosed());
    handle('computer:boardInk', ({ human }) => this.ink(Array.isArray(human) ? human : []));
    handle('computer:boardPicture', (req) => this.picture(req));
    handle('computer:boardSend', () => {
      // 送るのは Albireo の入力欄から（声でも送れる）。描くのをやめて、星の横の入力欄を開いて焦点を移す
      this.setMode('pass');
      setMainMode('compose');
    });
    this.stopSent = onDesktopDraftSent(() => {
      this.undoOpen = false;
      this.clearHuman(false);
    });
  }

  /** 試験と E2E 用の今の状態 */
  state() {
    const win = this.win && !this.win.isDestroyed() ? this.win : undefined;
    return {
      board: structuredClone(this.board),
      visible: Boolean(win?.isVisible()),
      bounds: win?.getBounds() ?? null,
      pointing: this.pointing,
      speechPointing: this.speechPointing,
      mouse: this.board.mode !== 'pass' ? 'draw' : this.hover ? 'hover' : 'pass',
    } as const;
  }

  /** ■ 止める: AI の書き込み・指差し・光の枠を消し、描くのもやめる。人の線（送る前の下書き）は残す */
  clear() {
    ++this.sequence;
    this.board.mode = 'pass';
    this.endMark();
    this.clearAi();
  }

  dispose() {
    this.stopSent?.();
    clearInterval(this.fgTimer);
    clearTimeout(this.markTimer);
    clearTimeout(this.pointTimer);
    this.releaseEsc();
    this.win?.destroy();
  }
}
