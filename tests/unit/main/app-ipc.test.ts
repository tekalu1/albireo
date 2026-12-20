// アプリ全体の IPC（app-ipc.ts）：画面の遷移先の制限・外の URL の渡し方・要求の形の確認
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

type Handler = (req: unknown, e: unknown) => unknown;
const h = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  appOn: new Map<string, (event: unknown, wc: unknown) => void>(),
  shellOpen: vi.fn(async (_url: string) => undefined),
  windows: new Map<object, { close: ReturnType<typeof vi.fn>; isDestroyed: () => boolean }>(),
  pageWins: {} as Record<string, unknown>,
  main: {
    answerMainParts: vi.fn(), dragMain: vi.fn(), getMainLayout: vi.fn(() => ({})), getMainWindow: vi.fn(() => null),
    goHome: vi.fn(), nudgeMain: vi.fn(), reportOrbRect: vi.fn(), setAgentState: vi.fn(), setDraft: vi.fn(),
    setHidden: vi.fn(), setMainHit: vi.fn(), setMainMode: vi.fn(),
  },
  tray: { popupMenu: vi.fn(), setMenuState: vi.fn() },
  pages: { openPageWindow: vi.fn() },
}));

vi.mock('electron', () => ({
  app: {
    getVersion: () => '0.0.0', getPath: () => '/tmp',
    on: (event: string, fn: (event: unknown, wc: unknown) => void) => { h.appOn.set(event, fn); },
  },
  BrowserWindow: {
    fromWebContents: (wc: object) => h.windows.get(wc) ?? null,
    getAllWindows: () => [],
  },
  shell: { openExternal: (url: string) => h.shellOpen(url) },
}));
vi.mock('../../../src/main/ipc/handle', () => ({
  broadcast: vi.fn(),
  handle: (channel: string, fn: Handler) => { h.handlers.set(channel, fn); },
}));
vi.mock('../../../src/main/windows/main-window', () => h.main);
vi.mock('../../../src/main/windows/tray', () => h.tray);
vi.mock('../../../src/main/settings/windows', () => ({
  openPageWindow: h.pages.openPageWindow,
  pageWindow: (page: string) => h.pageWins[page],
}));
vi.mock('../../../src/main/content/origin', () => ({ APP_ORIGIN: 'http://albireo.localhost' }));

const { isAppUrl, registerApp, getAppState } = await import('../../../src/main/app-ipc');

const env = process.env as Record<string, string | undefined>;
const originalDev = env.ELECTRON_RENDERER_URL;
const originalError = console.error;
beforeEach(() => {
  delete env.ELECTRON_RENDERER_URL;
  h.handlers.clear();
  h.appOn.clear();
  h.windows.clear();
  h.pageWins = {};
  h.shellOpen.mockReset();
  h.shellOpen.mockResolvedValue(undefined);
  for (const fn of Object.values(h.main)) if (vi.isMockFunction(fn)) fn.mockClear();
  h.tray.popupMenu.mockClear(); h.tray.setMenuState.mockClear(); h.pages.openPageWindow.mockClear();
  registerApp();
});
afterEach(() => {
  if (originalDev === undefined) delete env.ELECTRON_RENDERER_URL;
  else env.ELECTRON_RENDERER_URL = originalDev;
  console.error = originalError;
  vi.restoreAllMocks();
});

describe('アプリの URL の見分け', () => {
  const rendererFile = (name: string) => pathToFileURL(resolve('src/renderer', name)).href;

  it('同梱の画面（renderer）のファイルとアプリの origin だけを通す', () => {
    expect(isAppUrl('http://albireo.localhost/main.html')).toBe(true);
    expect(isAppUrl('http://albireo.localhost/_pleiad/s/albireo/file?path=x')).toBe(true);
    expect(isAppUrl(rendererFile('settings.html'))).toBe(true);
    expect(isAppUrl(rendererFile('notes.html') + '?id=n1')).toBe(true);
    expect(isAppUrl('http://albireo.localhost.evil/main.html')).toBe(false);
    expect(isAppUrl('https://example.com/')).toBe(false);
    expect(isAppUrl('file:///etc/passwd')).toBe(false);
    expect(isAppUrl(rendererFile('../main/app-ipc.ts'))).toBe(false);
    expect(isAppUrl(pathToFileURL(resolve('src/renderer-evil/main.html')).href)).toBe(false);
    expect(isAppUrl('javascript:alert(1)')).toBe(false);
  });

  it('dev では Vite のサーバーの origin だけを通す', () => {
    env.ELECTRON_RENDERER_URL = 'http://localhost:5173/';
    expect(isAppUrl('http://localhost:5173/main.html')).toBe(true);
    expect(isAppUrl('http://localhost:5173.evil/main.html')).toBe(false);
    expect(isAppUrl(rendererFile('settings.html'))).toBe(false);
  });
});

describe('外の URL の渡し方と画面の遷移の守り', () => {
  function guard() {
    const on = new Map<string, (event: unknown, url: string) => void>();
    let openHandler: ((details: { url: string }) => { action: string }) | undefined;
    const wc = {
      setWindowOpenHandler: (fn: (details: { url: string }) => { action: string }) => { openHandler = fn; },
      on: (name: string, fn: (event: unknown, url: string) => void) => { on.set(name, fn); },
    };
    h.appOn.get('web-contents-created')!({}, wc);
    return {
      open: (url: string) => openHandler!({ url }),
      navigate: (url: string) => {
        const prevented = vi.fn();
        on.get('will-navigate')!({ preventDefault: prevented }, url);
        return prevented;
      },
    };
  }

  it('http/https/mailto は外へ渡し、ほかの形は渡さない。開けなくても受け止めていない拒否を残さない', async () => {
    const g = guard();
    expect(g.open('https://example.com/a')).toEqual({ action: 'deny' });
    expect(g.open('mailto:someone@example.com')).toEqual({ action: 'deny' });
    g.open('javascript:alert(1)');
    g.open('file:///etc/passwd');
    expect(h.shellOpen.mock.calls.map(([url]) => url)).toEqual(['https://example.com/a', 'mailto:someone@example.com']);

    h.shellOpen.mockRejectedValueOnce(new Error('no handler'));
    g.open('mailto:nobody@example.com');
    await new Promise((resolve) => setTimeout(resolve, 0)); // 拒否を受け止めていないと、ここで試験が落ちる
  });

  it('アプリの外へ移ろうとしたときだけ止めて、外へ渡せるものは渡す', () => {
    const g = guard();
    expect(g.navigate('http://albireo.localhost/main.html')).not.toHaveBeenCalled();
    expect(g.navigate(pathToFileURL(resolve('src/renderer/settings.html')).href)).not.toHaveBeenCalled();
    expect(h.shellOpen).not.toHaveBeenCalled();
    expect(g.navigate('file:///etc/passwd')).toHaveBeenCalled();
    expect(h.shellOpen).not.toHaveBeenCalled();
    expect(g.navigate('https://example.com/')).toHaveBeenCalled();
    expect(h.shellOpen).toHaveBeenCalledWith('https://example.com/');
    expect(g.navigate('mailto:a@example.com')).toHaveBeenCalled();
    expect(h.shellOpen).toHaveBeenCalledWith('mailto:a@example.com');
  });
});

describe('要求の形を確かめてから使う', () => {
  const call = (channel: string, req: unknown, e: unknown = {}) => h.handlers.get(channel)!(req, e);

  it('win:* の壊れた要求は何もしない', () => {
    for (const [channel, req] of [
      ['win:setMainMode', null], ['win:setMainMode', { mode: 'other' }],
      ['win:open', { page: 'other' }],
      ['win:hit', { on: 'yes' }], ['win:hit', { on: true, stop: 'yes' }],
      ['win:orbRect', { x: 0, y: 0, width: -1, height: 10 }], ['win:orbRect', { x: '0', y: 0, width: 1, height: 1 }],
      ['win:parts', { id: 1.5, rects: [] }], ['win:parts', { id: 1, rects: 'x' }],
      ['win:menuState', { muted: true }],
      ['win:drag', { phase: 'start', kind: 'orb', x: NaN, y: 0 }], ['win:drag', { phase: 'other', kind: 'orb', x: 0, y: 0 }],
      ['win:nudge', { dx: 1 }],
      ['win:place', { action: 'other' }],
      ['win:draft', { on: 1 }],
    ] as const) {
      call(channel, req);
    }
    expect(h.main.setMainMode).not.toHaveBeenCalled();
    expect(h.pages.openPageWindow).not.toHaveBeenCalled();
    expect(h.main.setMainHit).not.toHaveBeenCalled();
    expect(h.main.reportOrbRect).not.toHaveBeenCalled();
    expect(h.main.answerMainParts).not.toHaveBeenCalled();
    expect(h.tray.setMenuState).not.toHaveBeenCalled();
    expect(h.main.dragMain).not.toHaveBeenCalled();
    expect(h.main.nudgeMain).not.toHaveBeenCalled();
    expect(h.main.goHome).not.toHaveBeenCalled();
    expect(h.main.setHidden).not.toHaveBeenCalled();
    expect(h.main.setDraft).not.toHaveBeenCalled();
    // 壊れた win:parts は答えてしまわない（id が無効・四角が空でも、有効な四角だけを渡すのは下の試験）
    call('app:setOff', { off: 'yes' });
    expect(getAppState().off).toBe(false);
  });

  it('正しい要求は通し、win:parts は形の正しい四角だけを渡す', () => {
    call('win:setMainMode', { mode: 'compose' });
    expect(h.main.setMainMode).toHaveBeenCalledWith('compose', { notify: false });
    call('win:open', { page: 'settings' });
    expect(h.pages.openPageWindow).toHaveBeenCalledWith('settings');
    call('win:hit', { on: true, stop: true });
    expect(h.main.setMainHit).toHaveBeenCalledWith(true, true);
    call('win:orbRect', null);
    expect(h.main.reportOrbRect).toHaveBeenCalledWith(null);
    call('win:orbRect', { x: 1, y: 2, width: 3, height: 4 });
    expect(h.main.reportOrbRect).toHaveBeenCalledWith({ x: 1, y: 2, width: 3, height: 4 });
    call('win:parts', { id: 7, rects: [{ name: 'ok', x: 1, y: 2, width: 3, height: 4 }, { name: 'bad', x: Infinity, y: 0, width: 1, height: 1 }] });
    expect(h.main.answerMainParts).toHaveBeenCalledWith(7, [{ name: 'ok', x: 1, y: 2, width: 3, height: 4 }]);
    call('win:menuState', { muted: true, off: false });
    expect(h.tray.setMenuState).toHaveBeenCalledWith({ muted: true, off: false });
    call('win:drag', { phase: 'start', kind: 'orb', x: 10, y: 20 });
    expect(h.main.dragMain).toHaveBeenCalledWith('start', 'orb', 10, 20);
    call('win:nudge', { dx: 16, dy: -16 });
    expect(h.main.nudgeMain).toHaveBeenCalledWith(16, -16);
    call('win:place', { action: 'hide' });
    expect(h.main.setHidden).toHaveBeenCalledWith(true);
    call('win:place', { action: 'show' });
    expect(h.main.setHidden).toHaveBeenCalledWith(false);
    call('win:place', { action: 'home' });
    expect(h.main.goHome).toHaveBeenCalled();
    call('win:draft', { on: true });
    expect(h.main.setDraft).toHaveBeenCalledWith(true);
    call('app:setOff', { off: true });
    expect(getAppState().off).toBe(true);
    call('app:setOff', { off: false });
    expect(getAppState().off).toBe(false);
  });

  it('win:close は設定・オンボーディングの最上位の枠だけを閉じる', () => {
    const settings = { close: vi.fn(), isDestroyed: () => false };
    const other = { close: vi.fn(), isDestroyed: () => false };
    const frame = {};
    const settingsSender = { mainFrame: frame };
    const otherSender = { mainFrame: frame };
    h.windows.set(settingsSender, settings);
    h.windows.set(otherSender, other);
    h.pageWins = { settings };
    // 最上位の枠でなければ閉じない
    call('win:close', undefined, { sender: settingsSender, senderFrame: {} });
    expect(settings.close).not.toHaveBeenCalled();
    call('win:close', undefined, { sender: settingsSender, senderFrame: frame });
    expect(settings.close).toHaveBeenCalledTimes(1);
    // 設定の窓でない（星など）は閉じない
    h.pageWins = {};
    call('win:close', undefined, { sender: settingsSender, senderFrame: frame });
    expect(settings.close).toHaveBeenCalledTimes(1);
    h.pageWins = { settings: other };
    call('win:close', undefined, { sender: otherSender, senderFrame: frame });
    expect(other.close).toHaveBeenCalledTimes(1);
  });
});
