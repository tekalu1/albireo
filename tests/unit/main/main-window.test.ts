// メインの窓（右下の星とパネル）：角の置き場・最前面・ポインターが来たら先にクリックを受ける（実機 の 4 件の直し）
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cornerBounds, drift, within } from '../../../src/main/windows/main-geom';

vi.useFakeTimers();

const fake = vi.hoisted(() => ({
  wins: [] as FakeWindow[],
  cursor: { x: 0, y: 0 },
  workArea: { x: 0, y: 0, width: 1920, height: 1032 },
  grow: 0, // 作った窓が大きく出る分（Windows の拡大率 175% で 464×680 が 469×684 ほどになる）
}));

class FakeWindow {
  calls: Record<string, unknown[][]> = {};
  handlers: Record<string, (() => void)[]> = {};
  webContents = { send: vi.fn() };
  bounds: { x: number; y: number; width: number; height: number };
  constructor(opts: { x: number; y: number; width: number; height: number }) {
    this.bounds = { x: opts.x, y: opts.y, width: opts.width + fake.grow, height: opts.height + fake.grow };
    fake.wins.push(this);
  }
  private call(name: string, ...args: unknown[]) { (this.calls[name] ??= []).push(args); }
  setAlwaysOnTop(...args: unknown[]) { this.call('setAlwaysOnTop', ...args); }
  setVisibleOnAllWorkspaces(...args: unknown[]) { this.call('setVisibleOnAllWorkspaces', ...args); }
  setIgnoreMouseEvents(...args: unknown[]) { this.call('setIgnoreMouseEvents', ...args); }
  once(ev: string, fn: () => void) { (this.handlers[ev] ??= []).push(fn); }
  on(ev: string, fn: () => void) { (this.handlers[ev] ??= []).push(fn); }
  emit(ev: string) { for (const fn of this.handlers[ev] ?? []) fn(); }
  isDestroyed() { return false; }
  isVisible() { return true; }
  setBounds(b: { x: number; y: number; width: number; height: number }) { this.call('setBounds', b); this.bounds = { ...b }; }
  getBounds() { return { ...this.bounds }; }
  focus() { this.call('focus'); }
  blur() { this.call('blur'); }
  isFocused() { return false; }
  showInactive() { this.call('showInactive'); }
  setOpacity() {}
}

vi.mock('electron', () => ({
  app: { focus: vi.fn() },
  screen: {
    getPrimaryDisplay: () => ({ workArea: fake.workArea }),
    on: vi.fn(),
    getCursorScreenPoint: () => fake.cursor,
  },
  BrowserWindow: FakeWindow,
}));
vi.mock('../../../src/main/windows/pages', () => ({ loadPage: vi.fn(async () => {}), secureWebPreferences: () => ({}) }));

const { createMainWindow, setMainMode, setMainHit, getPanelBounds, getOrbBounds } = await import('../../../src/main/windows/main-window');

const ignores = (w: FakeWindow) => (w.calls.setIgnoreMouseEvents ?? []).map((c) => c[0]);
const last = <T>(a: T[]) => a[a.length - 1];

beforeEach(() => {
  fake.cursor = { x: 0, y: 0 };
  fake.workArea = { x: 0, y: 0, width: 1920, height: 1032 };
  fake.grow = 0;
});
afterEach(() => {
  for (const w of fake.wins) w.emit('closed');
  fake.wins.length = 0;
  setMainMode('orb');
  setMainHit(false);
});

it('作業領域の右下の角に付け、作業領域より大きければ縮める（中身は右下に付くので切れるのは上・左の余白）', () => {
  const size = { w: 464, h: 680 };
  // 175%（2560×1600、タスクバー 48 画素）の作業領域は 1463×874 DIP
  expect(cornerBounds({ x: 0, y: 0, width: 1463, height: 874 }, size)).toEqual({ x: 999, y: 194, width: 464, height: 680 });
  // 250% では作業領域の高さが窓より低い
  expect(cornerBounds({ x: 0, y: 0, width: 1024, height: 612 }, size)).toEqual({ x: 560, y: 0, width: 464, height: 612 });
  // 主の画面が左上でない（ほかの画面が左にある）とき
  expect(cornerBounds({ x: -1920, y: 100, width: 1920, height: 1040 }, size)).toEqual({ x: -464, y: 460, width: 464, height: 680 });
  expect(drift({ x: 0, y: 0, width: 464, height: 680 }, { x: 0, y: 0, width: 469, height: 684 })).toBe(5);
  expect(within({ x: 10, y: 10 }, { x: 12, y: 12, width: 5, height: 5 }, 2)).toBe(true);
  expect(within({ x: 9, y: 10 }, { x: 12, y: 12, width: 5, height: 5 }, 2)).toBe(false);
});

it('作った窓が大きく出たら（Windows の拡大率 175%）置き直し、作業領域からはみ出さない', () => {
  fake.grow = 5;
  const win = createMainWindow() as unknown as FakeWindow;
  const b = win.getBounds();
  expect(b).toEqual({ x: 1920 - 464, y: 1032 - 680, width: 464, height: 680 });
  expect(b.x + b.width).toBeLessThanOrEqual(1920);
  expect(b.y + b.height).toBeLessThanOrEqual(1032);
  // 出したあとにも置き直す（出す拍子に大きさが変わることがあるため）
  win.bounds = { ...b, width: 470, height: 685 };
  win.emit('ready-to-show');
  expect(win.getBounds()).toEqual(b);
});

it('最前面はタスクバーより前の段で、ほかのアプリへ移ったら・窓に近づいたら取り直す', () => {
  const win = createMainWindow() as unknown as FakeWindow;
  expect(win.calls.setAlwaysOnTop).toEqual([[true, 'screen-saver']]);
  win.emit('blur');
  expect(win.calls.setAlwaysOnTop).toHaveLength(2);
  fake.cursor = { x: 1900, y: 1000 }; // 窓の四角の中へ
  vi.advanceTimersByTime(60);
  expect(win.calls.setAlwaysOnTop).toHaveLength(3);
  vi.advanceTimersByTime(60); // 中にいる間は繰り返さない
  expect(win.calls.setAlwaysOnTop).toHaveLength(3);
  expect(new Set(win.calls.setAlwaysOnTop.map((c) => c[1]))).toEqual(new Set(['screen-saver']));
});

it('ポインターが開いた画面の手前に来たら、画面の知らせ（win:hit）を待たずにクリックを受ける', () => {
  const win = createMainWindow() as unknown as FakeWindow;
  expect(last(ignores(win))).toBe(true); // 最初は全部を下へ通す
  setMainMode('panel');
  const p = getPanelBounds();
  fake.cursor = { x: p.x - 4, y: p.y + 100 }; // パネルの左の縁の 4 DIP 手前
  vi.advanceTimersByTime(60);
  expect(last(ignores(win))).toBe(false);
  fake.cursor = { x: p.x + 100, y: p.y + 100 };
  vi.advanceTimersByTime(20);
  expect(last(ignores(win))).toBe(false);
  // パネルの外（窓の左上の余白）では下へ通す
  const b = win.getBounds();
  fake.cursor = { x: b.x + 2, y: b.y + 2 };
  vi.advanceTimersByTime(20);
  expect(last(ignores(win))).toBe(true);
  // 吹き出しなど、画面が知らせた部品の上では受ける
  setMainHit(true);
  expect(last(ignores(win))).toBe(false);
  setMainHit(false);
  expect(last(ignores(win))).toBe(true);
});

it('星の形のときは星の上で受け、開いた・閉じたその場で受ける所を合わせる', () => {
  const win = createMainWindow() as unknown as FakeWindow;
  const o = getOrbBounds();
  fake.cursor = { x: o.x + 10, y: o.y + 10 };
  vi.advanceTimersByTime(60);
  expect(last(ignores(win))).toBe(false);
  // パネルの真ん中にポインターを置いたまま開く → その場で受ける
  const p = getPanelBounds();
  fake.cursor = { x: p.x + 50, y: p.y + 50 };
  vi.advanceTimersByTime(20);
  expect(last(ignores(win))).toBe(true);
  setMainMode('panel');
  expect(last(ignores(win))).toBe(false);
  setMainMode('orb');
  expect(last(ignores(win))).toBe(true);
});
