// メインの窓（星とパネル）：角の置き場・最前面・ポインターが来たら先にクリックを受ける（実機 の 4 件の直し）。
// 承認済み 2026-12-18：引いて動かす・吸い付く・置き場を覚える・隠す・ほかのアプリを押したら畳む
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cornerBounds, drift, within } from '../../../src/main/windows/main-geom';
import { MAIN_PARTS_ASK_MS } from '../../../src/shared/execution-limits';

vi.useFakeTimers();

const fake = vi.hoisted(() => ({
  wins: [] as FakeWindow[],
  cursor: { x: 0, y: 0 },
  workArea: { x: 0, y: 0, width: 1920, height: 1032 },
  grow: 0, // 作った窓が大きく出る分（Windows の拡大率 175% で 464×680 が 469×684 ほどになる）
  extra: [] as { id: number; workArea: { x: number; y: number; width: number; height: number } }[],
  focused: null as unknown,
  appOn: {} as Record<string, (() => void)[]>,
  settings: {} as Record<string, unknown>,
  saved: [] as unknown[],
}));

class FakeWindow {
  static getFocusedWindow() { return fake.focused; }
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
  isMinimized() { return false; }
  getOpacity() { return 1; }
  setBounds(b: { x: number; y: number; width: number; height: number }) { this.call('setBounds', b); this.bounds = { ...b }; }
  getBounds() { return { ...this.bounds }; }
  focus() { this.call('focus'); }
  blur() { this.call('blur'); }
  isFocused() { return false; }
  showInactive() { this.call('showInactive'); }
  setOpacity() {}
}

const all = () => [{ id: 1, workArea: fake.workArea }, ...fake.extra];
vi.mock('electron', () => ({
  app: { focus: vi.fn(), on: (ev: string, fn: () => void) => { (fake.appOn[ev] ??= []).push(fn); } },
  screen: {
    getPrimaryDisplay: () => ({ id: 1, workArea: fake.workArea }),
    getAllDisplays: () => all(),
    getDisplayNearestPoint: (p: { x: number; y: number }) =>
      all().find((d) => p.x >= d.workArea.x && p.x < d.workArea.x + d.workArea.width && p.y >= d.workArea.y && p.y < d.workArea.y + d.workArea.height) ?? all()[0],
    on: vi.fn(),
    getCursorScreenPoint: () => fake.cursor,
  },
  BrowserWindow: FakeWindow,
}));
vi.mock('../../../src/main/store/settings', () => ({
  loadSettings: () => fake.settings,
  saveSettings: (patch: unknown) => { fake.saved.push(patch); },
}));
vi.mock('../../../src/main/windows/pages', () => ({ loadPage: vi.fn(async () => {}), secureWebPreferences: () => ({}) }));

const mw = await import('../../../src/main/windows/main-window');
const { createMainWindow, setMainMode, setMainHit, getPanelBounds, getOrbBounds } = mw;
const { beginAiAct, resetAiActing } = await import('../../../src/main/windows/ai-acting');

const ignores = (w: FakeWindow) => (w.calls.setIgnoreMouseEvents ?? []).map((c) => c[0]);
const last = <T>(a: T[]) => a[a.length - 1];

beforeEach(() => {
  fake.cursor = { x: 0, y: 0 };
  fake.workArea = { x: 0, y: 0, width: 1920, height: 1032 };
  fake.grow = 0;
  fake.extra = [];
  fake.focused = null;
  fake.settings = {};
  fake.saved = [];
  mw.resetMainPlace();
  resetAiActing();
});
afterEach(() => {
  for (const w of fake.wins) w.emit('closed');
  fake.wins.length = 0;
  setMainMode('orb');
  setMainHit(false);
  mw.resetMainPlace();
});
/** ほかのアプリを押した（Albireo のどの窓にも焦点が無い）：焦点が外れた知らせの少し後に決める */
const blurToOtherApp = () => { for (const fn of fake.appOn['browser-window-blur'] ?? []) fn(); vi.advanceTimersByTime(100); };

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

it('最前面はタスクバーより前の段で、星の形のときはほかのアプリへ移ったら・窓に近づいたら取り直す', () => {
  const win = createMainWindow() as unknown as FakeWindow;
  expect(win.calls.setAlwaysOnTop).toEqual([[true, 'screen-saver']]);
  blurToOtherApp();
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

it('AI の操作の呼び出しの間は、ポインターがパネルの上でもクリックを下へ通し、終わったら受ける形へ戻す', () => {
  const win = createMainWindow() as unknown as FakeWindow;
  setMainMode('panel');
  const p = getPanelBounds();
  fake.cursor = { x: p.x + 100, y: p.y + 100 }; // 人のポインターがパネルの上（入力欄を押した直後）
  vi.advanceTimersByTime(60);
  expect(last(ignores(win))).toBe(false);
  const end = beginAiAct();
  expect(last(ignores(win))).toBe(true); // 始まったその場で通す
  vi.advanceTimersByTime(60); // ポインターを見る間隔が回っても、受ける形に戻さない
  setMainHit(true);
  expect(last(ignores(win))).toBe(true);
  setMainHit(true, true); // 操作が続いていても ■ の上で即座に受ける
  expect(last(ignores(win))).toBe(false);
  setMainHit(true);
  expect(last(ignores(win))).toBe(true);
  end();
  expect(last(ignores(win))).toBe(false); // 終われば、ポインターの位置どおりに受ける
  setMainHit(false);
});

const asks = (w: FakeWindow) => w.webContents.send.mock.calls.filter((c) => c[0] === 'win:partsAsk');

it('メインの窓の見えている UI の四角は、星・開いた画面・画面に聞いた部品（窓の透明な所は含めない）', async () => {
  const win = createMainWindow() as unknown as FakeWindow;
  const o = getOrbBounds();
  // 画面が答えない間は、星と開いたパネルの四角だけ
  const quiet = mw.getMainSurfaces();
  vi.advanceTimersByTime(MAIN_PARTS_ASK_MS);
  expect(await quiet).toEqual([{ ...o, name: 'b-orb' }]);
  setMainMode('panel');
  const p = getPanelBounds();
  const b = win.getBounds();
  // 窓の中の座標で答えた吹き出しは、画面の座標にして返る
  const asked = mw.getMainSurfaces();
  const { id } = asks(win).at(-1)![1] as { id: number };
  mw.answerMainParts(id, [{ name: 'bubble', x: 10, y: 20, width: 300, height: 80 }]);
  const got = await asked;
  expect(got).toContainEqual({ ...p, name: 'panel' });
  expect(got).toContainEqual({ name: 'bubble', x: b.x + 10, y: b.y + 20, width: 300, height: 80 });
  setMainMode('orb');
  const again = mw.getMainSurfaces();
  vi.advanceTimersByTime(MAIN_PARTS_ASK_MS);
  expect(await again).not.toContainEqual({ ...p, name: 'panel' });
});

it('画面へ聞くのは判定のときだけ。待機中（時間が経っても・ポインターが動いても）は何も聞かない・測らない', async () => {
  const win = createMainWindow() as unknown as FakeWindow;
  setMainMode('panel');
  fake.cursor = { x: 10, y: 10 };
  vi.advanceTimersByTime(60_000); // 待機中の 1 分
  fake.cursor = { x: 900, y: 500 };
  vi.advanceTimersByTime(60_000);
  expect(asks(win)).toHaveLength(0);
  // 遅れて届いた答え（待ちが無い）は捨てる
  mw.answerMainParts(999, [{ name: 'bubble', x: 0, y: 0, width: 1, height: 1 }]);
  const asked = mw.getMainSurfaces();
  expect(asks(win)).toHaveLength(1);
  vi.advanceTimersByTime(MAIN_PARTS_ASK_MS);
  await asked;
  // 判定が終われば、待ちは残らない（タイマーも残さない）
  expect(vi.getTimerCount()).toBeLessThanOrEqual(1); // ポインターを見る間隔だけ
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

it('ほかのアプリを押したら開いた画面を星へ畳む。焦点がほかの Albireo の窓へ移っただけなら畳まない', () => {
  createMainWindow();
  setMainMode('panel');
  fake.focused = {}; // 設定の板などへ移った
  blurToOtherApp();
  expect(mw.getMainMode()).toBe('panel');
  fake.focused = null;
  blurToOtherApp();
  expect(mw.getMainMode()).toBe('orb');
});

it('ピン留めの間・AI が操作している間は畳まず、書きかけがあれば畳まずに後ろへ回し、押せば前へ戻す', () => {
  const win = createMainWindow() as unknown as FakeWindow;
  setMainMode('panel');
  mw.setPinned(true);
  blurToOtherApp();
  expect(mw.getMainMode()).toBe('panel');
  expect(last(win.calls.setAlwaysOnTop)).toEqual([true, 'screen-saver']);
  mw.setPinned(false);
  const end = beginAiAct();
  blurToOtherApp();
  expect(mw.getMainMode()).toBe('panel');
  end();
  vi.advanceTimersByTime(2000); // 操作の後の少しの間が過ぎた
  mw.setDraft(true);
  blurToOtherApp();
  expect(mw.getMainMode()).toBe('panel');
  expect(mw.isBehind()).toBe(true);
  expect(last(win.calls.setAlwaysOnTop)).toEqual([false]);
  // ポインターが近づいても、開いた画面は後ろのまま（押せば前へ戻る）
  const p = getPanelBounds();
  fake.cursor = { x: p.x + 10, y: p.y + 10 };
  vi.advanceTimersByTime(60);
  expect(last(win.calls.setAlwaysOnTop)).toEqual([false]);
  for (const fn of fake.appOn['browser-window-focus'] ?? []) fn();
  expect(mw.isBehind()).toBe(false);
  expect(last(win.calls.setAlwaysOnTop)).toEqual([true, 'screen-saver']);
  // ピンの状態は画面へ知らせる
  mw.setPinned(true);
  const lay = last(win.webContents.send.mock.calls.filter((c) => c[0] === 'win:layout'))[1];
  expect(lay.pinned).toBe(true);
  mw.setDraft(false);
});

it('星を引いて動かすと窓が付いて行き、端の近くで離すと余白の位置へ吸い付き、置き場を覚える', () => {
  const win = createMainWindow() as unknown as FakeWindow;
  const o = getOrbBounds(); // 定位置：右下の角から横 32・縦 24
  expect(o).toEqual({ x: 1920 - 32 - 64, y: 1032 - 24 - 64, width: 64, height: 64 });
  mw.dragMain('start', 'orb', o.x + 30, o.y + 30);
  mw.dragMain('move', 'orb', 600, 400);
  // 引いている間は窓の外でもクリックを受け続ける
  expect(last(ignores(win))).toBe(false);
  expect(fake.saved).toHaveLength(0);
  // 左上の角の近く（左の端から 40、上の端から 30）で離す
  mw.dragMain('end', 'orb', 40 + 30, 30 + 30);
  expect(getOrbBounds()).toEqual({ x: 32, y: 24, width: 64, height: 64 });
  expect(fake.saved).toEqual([{ place: { display: 1, corner: 'tl', dx: 32, dy: 24 } }]);
  // 左上では右下へ開く
  expect(mw.getOpenDir()).toEqual({ x: 'right', y: 'down' });
  const b = win.getBounds();
  expect(b.x).toBe(0);
  expect(b.y).toBe(0);
  const lay = last(win.webContents.send.mock.calls.filter((c) => c[0] === 'win:layout'))[1];
  expect(lay.dir).toEqual({ x: 'right', y: 'down' });
  expect(lay.orb).toEqual({ x: 32, y: 24 });
  expect(lay.dragging).toBe(false);
  // 開いた画面は作業領域の中
  const p = getPanelBounds();
  expect(p.x).toBeGreaterThanOrEqual(0);
  expect(p.y + p.height).toBeLessThanOrEqual(1032);
});

it('真ん中のあたりで離すとその場に置き、開いた画面の見出しを引くと閉じたときの星は画面の角へ行く', () => {
  createMainWindow();
  const o = getOrbBounds();
  mw.dragMain('start', 'orb', o.x, o.y);
  mw.dragMain('end', 'orb', 700, 300);
  expect(getOrbBounds()).toEqual({ x: 700, y: 300, width: 64, height: 64 });
  expect(mw.getOpenDir()).toEqual({ x: 'right', y: 'down' }); // 左上の半分では右下へ
  setMainMode('panel');
  const p = getPanelBounds();
  expect(p).toEqual({ x: 700, y: 300, width: 380, height: 520 });
  // 見出しを右下の半分へ引く
  mw.dragMain('start', 'panel', p.x + 100, p.y + 10);
  mw.dragMain('move', 'panel', p.x + 100 + 400, p.y + 10 + 50);
  expect(mw.getOpenDir()).toEqual({ x: 'right', y: 'down' }); // 引いている間は向きを変えない
  mw.dragMain('end', 'panel', p.x + 100 + 400, p.y + 10 + 50);
  const q = getPanelBounds();
  // 中心が右下の半分なので、左上へ開く向きになり、星は開いた画面の右下の角に付く
  expect(mw.getOpenDir()).toEqual({ x: 'left', y: 'up' });
  const orb = mw.getMainLayout();
  expect(orb.dir).toEqual({ x: 'left', y: 'up' });
  setMainMode('orb');
  const c = getOrbBounds();
  expect(c.x + c.width).toBe(q.x + q.width);
  expect(c.y + c.height).toBe(q.y + q.height);
});

it('矢印キーで動かし、作業領域の外へは出さない。元の位置に戻すで右下の定位置へ', () => {
  createMainWindow();
  expect(mw.isAtHome()).toBe(true);
  mw.nudgeMain(-16, 0);
  expect(getOrbBounds().x).toBe(1920 - 32 - 64 - 16);
  expect(mw.isAtHome()).toBe(false);
  mw.nudgeMain(0, 64 * 10);
  const o = getOrbBounds();
  expect(o.y + o.height).toBe(1032 - 8);
  mw.goHome();
  expect(getOrbBounds()).toEqual({ x: 1920 - 32 - 64, y: 1032 - 24 - 64, width: 64, height: 64 });
  expect(mw.isAtHome()).toBe(true);
  expect(last(fake.saved)).toEqual({ place: { display: 1, corner: 'br', dx: 32, dy: 24 } });
});

it('一時的に隠すと近い端にタブだけ残し、開くと隠していたのを戻す', () => {
  const win = createMainWindow() as unknown as FakeWindow;
  mw.setHidden(true);
  expect(mw.isHidden()).toBe(true);
  const t = getOrbBounds();
  expect(t.width).toBe(18);
  expect(t.height).toBe(56);
  expect(t.x + t.width).toBe(1920); // 右の端
  const b = win.getBounds();
  expect(b.x + b.width).toBe(1920);
  const lay = last(win.webContents.send.mock.calls.filter((c) => c[0] === 'win:layout'))[1];
  expect(lay.hidden?.side).toBe('right');
  setMainMode('panel');
  expect(mw.isHidden()).toBe(false);
  // 開いていれば、隠すと畳む
  mw.setHidden(true);
  expect(mw.getMainMode()).toBe('orb');
});

it('起動のときは覚えた置き場へ戻し、その画面が無ければ主の画面の同じ角へ置く', () => {
  fake.extra = [{ id: 2, workArea: { x: 1920, y: 0, width: 1280, height: 800 } }];
  fake.settings = { place: { display: 2, corner: 'tl', dx: 100, dy: 50 } };
  createMainWindow();
  expect(getOrbBounds()).toEqual({ x: 1920 + 100, y: 50, width: 64, height: 64 });
  for (const w of fake.wins) w.emit('closed');
  fake.wins.length = 0;
  mw.resetMainPlace();
  fake.extra = [];
  createMainWindow();
  expect(getOrbBounds()).toEqual({ x: 100, y: 50, width: 64, height: 64 });
});

it('ほかの画面へ引いて移すと、その画面と角を覚える', () => {
  fake.extra = [{ id: 2, workArea: { x: 1920, y: 0, width: 1280, height: 800 } }];
  createMainWindow();
  const o = getOrbBounds();
  mw.dragMain('start', 'orb', o.x, o.y);
  mw.dragMain('end', 'orb', 1920 + 1280 - 40 - 64, 800 - 30 - 64);
  expect(getOrbBounds()).toEqual({ x: 1920 + 1280 - 32 - 64, y: 800 - 24 - 64, width: 64, height: 64 });
  expect(last(fake.saved)).toEqual({ place: { display: 2, corner: 'br', dx: 32, dy: 24 } });
  expect(mw.getMainWorkArea()).toEqual({ x: 1920, y: 0, width: 1280, height: 800 });
});
