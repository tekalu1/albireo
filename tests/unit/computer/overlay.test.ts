// 画面の一時ホワイトボードの窓（src/main/computer/overlay.ts）: 入力の通し方の切り替え・消す決まり・人の絵を送信に添える流れ
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => {
  const handlers = new Map<string, (req: any, event?: { sender: unknown }) => any>();
  const sent: { channel: string; payload: unknown; win: unknown }[] = [];
  const shortcuts = new Map<string, () => void>();
  class FakeWindow {
    static all: FakeWindow[] = [];
    destroyed = false; visible = false; focusable = false;
    ignore: { on: boolean; forward?: boolean }[] = [];
    protectedContent = false;
    protectionCalls: boolean[] = [];
    bounds: any;
    events = new Map<string, () => void>();
    webContents = { send: () => {} };
    constructor(o: any) { this.bounds = { x: o.x, y: o.y, width: o.width, height: o.height }; FakeWindow.all.push(this); }
    setContentProtection(v: boolean) { this.protectedContent = v; this.protectionCalls.push(v); }
    setIgnoreMouseEvents(on: boolean, o?: { forward?: boolean }) { this.ignore.push({ on, ...(o ?? {}) }); }
    setAlwaysOnTop() {}
    setFocusable(v: boolean) { this.focusable = v; }
    focus() { FakeWindow.focused = this; }
    static focused?: FakeWindow;
    isFocused() { return FakeWindow.focused === this; }
    on(ev: string, fn: () => void) { this.events.set(ev, fn); }
    isDestroyed() { return this.destroyed; }
    destroy() { if (this.destroyed) return; this.destroyed = true; this.events.get('closed')?.(); }
    isVisible() { return this.visible; }
    showInactive() { this.visible = true; }
    setBounds(b: any) { this.bounds = b; }
    getBounds() { return this.bounds; }
  }
  const display = { id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, size: { width: 1440, height: 900 }, scaleFactor: 2 };
  const main = { isDestroyed: () => false };
  return { handlers, sent, shortcuts, FakeWindow, display, main, setMainMode: vi.fn() };
});

vi.mock('electron', () => ({
  BrowserWindow: h.FakeWindow,
  nativeImage: {
    createFromBuffer: () => ({
      isEmpty: () => false,
      getSize: () => ({ width: 8, height: 4 }),
      toBitmap: () => new Uint8Array(8 * 4 * 4).fill(255).fill(0, 0, 4),
    }),
  },
  desktopCapturer: { getSources: vi.fn(async () => []) },
  globalShortcut: {
    register: (k: string, fn: () => void) => { h.shortcuts.set(k, fn); return true; },
    unregister: (k: string) => { h.shortcuts.delete(k); },
  },
  screen: {
    screenToDipPoint: (p: any) => p,
    getDisplayMatching: () => h.display,
    getDisplayNearestPoint: ({ x }: { x: number }) => x < 0
      ? { ...h.display, id: 2, bounds: { ...h.display.bounds, x: -1440 } } : h.display,
    getPrimaryDisplay: () => h.display,
  },
}));
vi.mock('../../../src/main/ipc/handle', () => ({
  handle: (ch: string, fn: (req: any) => any) => { h.handlers.set(ch, fn); },
  sendTo: (win: unknown, channel: string, payload: unknown) => { h.sent.push({ win, channel, payload: structuredClone(payload) }); },
}));
vi.mock('../../../src/main/windows/main-window', () => ({
  getMainWindow: () => h.main,
  getOrbBounds: () => ({ x: 1340, y: 800, width: 64, height: 64 }),
  setMainMode: h.setMainMode,
}));
vi.mock('../../../src/main/windows/pages', () => ({
  loadPage: async () => {},
  secureWebPreferences: () => ({}),
}));

vi.mock('../../../src/main/crash-log', () => ({ logCrash: vi.fn() }));
import { logCrash } from '../../../src/main/crash-log';
import { Overlay } from '../../../src/main/computer/overlay';
import { desktopDraftSent, linkDesktopDraft, type DesktopDraftPicture } from '../../../src/main/computer/board-link';

const win = () => h.FakeWindow.all.at(-1)!;
const last = (channel: string) => h.sent.filter((s) => s.channel === channel).at(-1)?.payload as any;
const invoke = (ch: string, req?: unknown) => h.handlers.get(ch)!(req);
const RECT = { shape: 'rect', x: 0.1, y: 0.1, w: 0.2, h: 0.2 };

let drafts: (DesktopDraftPicture | null)[];
let overlay: Overlay;
const shot = new Uint8Array([1, 2, 3]);
beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(logCrash).mockClear();
  h.FakeWindow.all = [];
  h.sent.length = 0;
  h.handlers.clear();
  h.shortcuts.clear();
  drafts = [];
  linkDesktopDraft((p) => drafts.push(p));
  overlay = new Overlay({ lastShot: () => null, foreground: async () => null, capture: async () => shot });
  overlay.register();
});
afterEach(() => { overlay.dispose(); vi.useRealTimers(); });

describe('AI の書き込み', () => {
  test('窓は録画や画面共有に写るようにし、既定は下のアプリへ入力を通す。印は割合から窓の DIP に直して出す', async () => {
    const text = await overlay.annotate({ title: 't', marks: [RECT] });
    expect(text).toMatch(/Drew 1 mark/);
    expect(win().protectedContent).toBe(false);
    expect(win().protectionCalls).not.toContain(true);
    expect(win().ignore.at(-1)).toEqual({ on: true, forward: true });
    expect(win().visible).toBe(true);
    const board = last('computer:board');
    expect(board.ai[0]).toMatchObject({ shape: 'rect', color: 'red', x: 144, y: 90, w: 288, h: 180 });
    expect(board.palette).toBe(true);
    // 星の目は印の真ん中（左上）を向く
    const look = last('computer:look');
    expect(look.x).toBeLessThan(0);
    expect(look.y).toBeLessThan(0);
  });
  test('印の窓には撮り直さずに求めた文字や線の位置だけを渡し、印と一緒に消す', async () => {
    overlay.dispose();
    const capture = vi.fn(async () => shot);
    overlay = new Overlay({
      lastShot: () => ({ origin: { x: 0, y: 0 }, width: 8, height: 4, scale: 1, jpeg: shot }),
      foreground: async () => null, capture,
    });
    overlay.register();
    await overlay.annotate({ title: 't', marks: [RECT] });
    const board = last('computer:board');
    expect(board.detail).toEqual({ cols: 2, rows: 1, cells: new Uint8Array([1, 0]) });
    expect(board).not.toHaveProperty('jpeg');
    expect(capture).not.toHaveBeenCalled();
    overlay.clearAi();
    expect(overlay.state().board.detail).toBeUndefined();
  });
  test('append は足し、replace は替える。screen_clear で消して窓を閉じ、目を正面に戻す', async () => {
    await overlay.annotate({ title: 't', marks: [RECT] });
    await overlay.annotate({ title: 't', mode: 'append', marks: [RECT] });
    expect(overlay.state().board.ai).toHaveLength(2);
    await overlay.annotate({ title: 't', marks: [RECT] });
    expect(overlay.state().board.ai).toHaveLength(1);
    overlay.clearAi();
    expect(last('computer:look')).toBeNull();
    expect(win().destroyed).toBe(true);
  });
  test('point はゴーストで指して、少し経つと消える（印は残さない）', async () => {
    await overlay.annotate({ title: 't', mode: 'point', marks: [{ shape: 'comment', x: 0.5, y: 0.5, label: 'ここ' }] });
    expect(last('computer:point')).toMatchObject({ x: 720, y: 450, label: 'ここ' });
    expect(overlay.state().board.ai).toHaveLength(0);
    expect(overlay.state().pointing).toBe(true);
    vi.advanceTimersByTime(4000);
    expect(last('computer:point')).toBeNull();
    expect(overlay.state().pointing).toBe(false);
  });
  test('描き直し前の問い合わせが遅れても、2 番目の強調を消さない', async () => {
    overlay.dispose();
    let resolve!: (value: { key: string; displayId: number }) => void;
    const pending = new Promise<{ key: string; displayId: number }>((done) => { resolve = done; });
    const foreground = vi.fn(async () => ({ key: 'new', displayId: 1 }))
      .mockResolvedValueOnce({ key: 'old', displayId: 1 }).mockReturnValueOnce(pending);
    overlay = new Overlay({ foreground });
    await overlay.annotate({ marks: [RECT] });
    await vi.advanceTimersByTimeAsync(800);
    await overlay.annotate({ marks: [RECT, RECT] });
    overlay.focusAi(1);
    overlay.focusAi(2);
    resolve({ key: 'old', displayId: 1 });
    await vi.advanceTimersByTimeAsync(800);
    expect(overlay.state().board.activeIndex).toBe(2);
    expect(overlay.state().board.ai).toHaveLength(2);
    expect(logCrash).toHaveBeenCalledExactlyOnceWith('overlay.clear', 'reason=replace count=1 display=1');
  });

  test('前のアプリが替わったら AI の印を消す（Albireo 自身が前のときは数えない）', async () => {
    const seq: (string | null)[] = [null, 'app:a', 'app:a', 'app:b'];
    overlay.dispose();
    overlay = new Overlay({ lastShot: () => null, foreground: async () => { const v = seq.length ? seq.shift()! : 'app:b'; return v ? { key: v, displayId: 1 } : null; }, capture: async () => shot });
    overlay.register();
    await overlay.annotate({ title: 't', marks: [RECT] });
    for (let i = 0; i < 2; i++) await vi.advanceTimersByTimeAsync(800);
    expect(overlay.state().board.ai).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(800);
    expect(overlay.state().board.ai).toHaveLength(0);
  });
});

describe('複数の画面', () => {
  let x: number;
  let front: { key: string; displayId: number };
  beforeEach(() => {
    overlay.dispose();
    x = 0;
    front = { key: 'a', displayId: 1 };
    overlay = new Overlay({
      lastShot: () => ({ origin: { x, y: 0 }, width: 1440, height: 900, scale: 1 }),
      foreground: async () => front,
      capture: async () => shot,
    });
    overlay.register();
  });
  const draw = async (id: number, mode = 'replace') => {
    x = id === 1 ? 0 : -1440;
    await overlay.annotate({ title: 't', marks: [RECT], mode });
  };
  const on = (id: number, channel: string, req?: unknown) =>
    h.handlers.get('computer:board' + channel)!(req, { sender: h.FakeWindow.all[id - 1]!.webContents });

  test('追記・置き換えは撮影した画面だけ。スクロールもその画面だけで、全消去は両方に効く', async () => {
    await draw(1);
    await draw(2, 'append');
    expect(overlay.state(1).visible).toBe(true);
    expect(overlay.state(2).bounds?.x).toBe(-1440);
    await draw(1, 'append');
    expect(overlay.state(1).board.ai).toHaveLength(2);
    await draw(2);
    expect(overlay.state(1).board.ai).toHaveLength(2);
    expect(overlay.state(2).board.ai).toHaveLength(1);
    overlay.clearAiTarget();
    expect(overlay.state(2).visible).toBe(false);
    expect(overlay.state(1).board.ai).toHaveLength(2);
    await draw(2);
    overlay.clearAi();
    expect(overlay.state(1).visible).toBe(false);
    expect(overlay.state(2).visible).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('追記・窓の再作成で比較元を取り直し、別の画面の監視は続ける', async () => {
    await draw(1);
    front = { key: 'b', displayId: 2 };
    await draw(2);
    front = { key: 'c', displayId: 1 };
    await draw(1, 'append');
    await vi.advanceTimersByTimeAsync(800);
    expect(overlay.state(1).board.ai).toHaveLength(2);
    overlay.clearAiTarget();
    front = { key: 'd', displayId: 1 };
    await draw(1);
    await vi.advanceTimersByTimeAsync(800);
    expect(overlay.state(1).visible).toBe(true);
    front = { key: 'e', displayId: 2 };
    await vi.advanceTimersByTimeAsync(800);
    expect(overlay.state(2).visible).toBe(false);
    overlay.clearAi();
    overlay.clearAi();
    expect(vi.mocked(logCrash).mock.calls).toEqual([
      ['overlay.clear', 'reason=scroll count=2 display=1'],
      ['overlay.clear', 'reason=foreground-change count=1 display=2'],
      ['overlay.clear', 'reason=screen_clear count=1 display=1'],
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('閉じる・復元後の停止で実際に消した数を記録する', async () => {
    await draw(1);
    await draw(1, 'append');
    on(1, 'Clear');
    await on(1, 'Restore');
    overlay.clear();
    expect(vi.mocked(logCrash).mock.calls).toEqual([
      ['overlay.clear', 'reason=close count=2 display=1'],
      ['overlay.clear', 'reason=stop count=2 display=1'],
    ]);
  });

  test('別画面への切り替えで指差し専用の印が消えた場合だけ記録する', async () => {
    await overlay.annotate({ marks: [{ ...RECT, shape: 'point' }] });
    overlay.focusAi(1);
    await draw(2);
    overlay.focusAi(1);
    await draw(1);
    expect(overlay.state(2).board.ai).toHaveLength(1);
    expect(logCrash).toHaveBeenCalledExactlyOnceWith('overlay.clear', 'reason=display-switch count=1 display=1');
  });

  test('前面の窓は同じ画面の前回値と比較する', async () => {
    await draw(1);
    await draw(2);
    front = { key: 'b', displayId: 2 };
    await vi.advanceTimersByTimeAsync(800);
    expect(overlay.state(2).board.ai).toHaveLength(1);
    front = { key: 'c', displayId: 1 };
    await vi.advanceTimersByTimeAsync(800);
    expect(overlay.state(1).board.ai).toHaveLength(0);
    expect(overlay.state(2).board.ai).toHaveLength(1);
  });

  test('読み上げは最後に印を書いた画面を指し、別の画面の閉じる・元に戻すと混ざらない', async () => {
    await draw(1);
    overlay.focusAi(1);
    await draw(2);
    expect(overlay.state(1).speechPointing).toBe(false);
    on(1, 'Set', { mode: 'pencil' });
    overlay.focusAi(1);
    expect(overlay.state(2).board.activeIndex).toBe(1);
    const look = last('computer:look');
    on(1, 'Clear');
    expect(last('computer:look')).toEqual(look);
    expect(overlay.state(1).board.ai).toHaveLength(0);
    expect(overlay.state(2).speechPointing).toBe(true);
    await on(1, 'Restore');
    expect(overlay.state(1).mouse).toBe('draw');
    expect(overlay.state(2).mouse).toBe('pass');
    overlay.focusAi(null);
    expect(overlay.state(2).speechPointing).toBe(false);
  });

  test('両方で描いているときは焦点のある窓だけに Esc を渡す', async () => {
    await draw(1);
    await draw(2);
    on(2, 'Set', { mode: 'rect' });
    on(1, 'Set', { mode: 'pencil' });
    h.shortcuts.get('Escape')!();
    const escapes = h.sent.filter((s) => s.channel === 'computer:boardEscape');
    expect(escapes).toHaveLength(1);
    expect(escapes[0]!.win).toBe(h.FakeWindow.all[0]);
  });

  test('手書きは送信元ごとに保持し、送った画面の線だけ消す', async () => {
    await draw(1);
    await draw(2);
    for (const id of [1, 2]) {
      const human = [{ t: 'line', c: 'red', pts: [[id, id]] }];
      const { seq } = await on(id, 'Ink', { human });
      on(id, 'Picture', { seq, png: new Uint8Array([id]) });
    }
    overlay.clearAi();
    expect(drafts.at(-1)?.png[0]).toBe(2);
    on(1, 'Send');
    expect(drafts.at(-1)?.png[0]).toBe(1);
    desktopDraftSent();
    expect(overlay.state(1).board.human).toHaveLength(0);
    expect(overlay.state(2).board.human).toHaveLength(1);
    expect(drafts.at(-1)?.png[0]).toBe(2);
  });
});

describe('パレットと人の描き足し', () => {
  test('パレットに乗った間だけ入力を受け、描く間は焦点も取って Esc で戻す', async () => {
    await overlay.annotate({ title: 't', marks: [RECT] });
    invoke('computer:boardHover', { over: true });
    expect(win().ignore.at(-1)).toEqual({ on: false });
    expect(overlay.state().mouse).toBe('hover');
    invoke('computer:boardHover', { over: false });
    expect(win().ignore.at(-1)).toEqual({ on: true, forward: true });
    invoke('computer:boardSet', { mode: 'pencil', color: 'blue' });
    expect(overlay.state().mouse).toBe('draw');
    expect(overlay.state().board.color).toBe('blue');
    expect(win().focusable).toBe(true);
    expect(win().ignore.at(-1)).toEqual({ on: false });
    // Esc は画面へ渡す（選んだ書き込みがあれば画面が外し、無ければ画面が pass に戻す）
    h.shortcuts.get('Escape')!();
    expect(h.sent.some((s) => s.channel === 'computer:boardEscape')).toBe(true);
    expect(overlay.state().mouse).toBe('draw');
    invoke('computer:boardSet', { mode: 'pass' });
    expect(overlay.state().mouse).toBe('pass');
    expect(win().focusable).toBe(false);
    expect(h.shortcuts.has('Escape')).toBe(false);
  });
  test('人の画面メモを撮る間も、窓を録画の対象のままにする', async () => {
    await overlay.openBoard();
    await invoke('computer:boardInk', { human: [{ t: 'line', c: 'red', pts: [[1, 1], [20, 20]] }] });
    expect(win().protectionCalls).not.toContain(true);
    expect(win().protectedContent).toBe(false);
  });
  test('描いた線ごとに画面を写して返し、焼き込んだ絵を次の送信に添える。古い版の絵は捨てる', async () => {
    await overlay.annotate({ title: 't', marks: [RECT] });
    invoke('computer:boardSet', { mode: 'pencil' });
    const ink = [{ t: 'line', c: 'red', pts: [[1, 1], [20, 20]] }];
    const first = await invoke('computer:boardInk', { human: ink });
    expect(first.shot).toBe(shot);
    const second = await invoke('computer:boardInk', { human: [...ink, { t: 'rect', c: 'green', x: 1, y: 1, w: 9, h: 9 }] });
    invoke('computer:boardPicture', { seq: first.seq, png: new Uint8Array([9]) });
    expect(drafts).toHaveLength(0);
    invoke('computer:boardPicture', { seq: second.seq, png: new Uint8Array([7]), thumb: new Uint8Array([8]) });
    expect(drafts.at(-1)).toMatchObject({ name: 'screen-memo.png' });
    expect([...drafts.at(-1)!.png]).toEqual([7]);
    // 送ったら人の線を消す（取り下げの null は送らない）
    desktopDraftSent();
    expect(overlay.state().board.human).toHaveLength(0);
    expect(drafts.at(-1)).not.toBeNull();
  });
  test('■ 止めるは AI の印と描くのを止め、人の線（送る前の下書き）は残す。✖ は全部消して絵も取り下げる', async () => {
    await overlay.annotate({ title: 't', marks: [RECT] });
    invoke('computer:boardSet', { mode: 'rect' });
    await invoke('computer:boardInk', { human: [{ t: 'rect', c: 'red', x: 1, y: 1, w: 9, h: 9 }] });
    overlay.clear();
    expect(overlay.state().board).toMatchObject({ ai: [], mode: 'pass' });
    expect(overlay.state().board.human).toHaveLength(1);
    expect(win().destroyed).toBe(false);
    invoke('computer:boardClear');
    expect(overlay.state().board.human).toHaveLength(0);
    expect(drafts.at(-1)).toBeNull();
    // ✖の直後は元に戻すの間だけ窓を残す。元に戻すが閉じたら畳む
    expect(win().destroyed).toBe(false);
    invoke('computer:boardUndoState', { open: false });
    expect(win().destroyed).toBe(true);
  });
  test('下を操作で最後の線を消しても、復元の札がある間は窓を残す', async () => {
    await overlay.openBoard();
    const human = [{ t: 'line', c: 'red', pts: [[1, 1]] }];
    await invoke('computer:boardInk', { human });
    overlay.setMode('pass');
    invoke('computer:boardUndoState', { open: true });
    await invoke('computer:boardInk', { human: [] });
    expect(win().destroyed).toBe(false);
    invoke('computer:boardHover', { over: true });
    expect(overlay.state().mouse).toBe('hover');
    await invoke('computer:boardInk', { human });
    invoke('computer:boardUndoState', { open: false });
    expect(overlay.state().board.human).toEqual(human);
  });
  test('閉じる前の一時的な指差しも復元する', async () => {
    await overlay.openBoard();
    await overlay.annotate({ title: 't', mode: 'point', marks: [RECT] });
    expect(invoke('computer:boardClear')).toBe(true);
    expect(overlay.state().pointing).toBe(false);
    await invoke('computer:boardRestore');
    expect(overlay.state().pointing).toBe(true);
  });
  test('✖で消した AI の印・人の書き込み・道具を元に戻し、人のコメントは絵の情報に文字でも残す', async () => {
    await overlay.annotate({ title: 't', marks: [RECT] });
    invoke('computer:boardSet', { mode: 'pencil' });
    const human = [
      { t: 'line', c: 'red', pts: [[1, 1], [20, 20]] },
      { t: 'comment', c: 'blue', x: 30, y: 40, text: 'ここを直して' },
    ];
    await invoke('computer:boardInk', { human });
    invoke('computer:boardClear');
    expect(overlay.state().board).toMatchObject({ ai: [], human: [], mode: 'pass' });
    const back = await invoke('computer:boardRestore');
    expect(back.shot).toBe(shot);
    expect(overlay.state().board.mode).toBe('pencil');
    expect(overlay.state().board.ai).toHaveLength(1);
    expect(overlay.state().board.human).toMatchObject(human);
    invoke('computer:boardPicture', { seq: back.seq, png: new Uint8Array([7]), thumb: new Uint8Array([8]) });
    expect(drafts.at(-1)).toMatchObject({ name: 'screen-memo.png', comments: ['ここを直して'] });
    // 戻し終えたスナップショットは 1 回限り
    const again = await invoke('computer:boardRestore');
    expect(again).toBeNull();
    const ready = drafts.at(-1);
    invoke('computer:boardClear');
    expect(drafts.at(-1)).toBeNull();
    expect(await invoke('computer:boardRestore')).toBeNull();
    expect(drafts.at(-1)).toBe(ready);
  });
  test('［パネルを開いて送る］は描くのをやめてパネルを開く。隠すは書き込みを薄くする印を渡す', async () => {
    await overlay.annotate({ title: 't', marks: [RECT] });
    invoke('computer:boardSet', { hidden: true });
    expect(last('computer:board').hidden).toBe(true);
    invoke('computer:boardSet', { mode: 'pencil' });
    invoke('computer:boardSend');
    expect(h.setMainMode).toHaveBeenCalledWith('compose');
    expect(overlay.state().mouse).toBe('pass');
  });
});
