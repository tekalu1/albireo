import { beforeEach, expect, it, vi } from 'vitest';

// 声の隠れ窓は、終了が途中で取り消されたり描画が落ちたりしても、死んだままにしない（本体の窓があれば開き直す）。
const fake = vi.hoisted(() => {
  const handlers = new Map<string, (req: any, e: any) => unknown>();
  const appHandlers = new Map<string, (...args: any[]) => void>();
  const windows: any[] = [];
  const makeWin = () => {
    const listeners = new Map<string, (...args: any[]) => void>();
    const win = {
      listeners,
      webContents: { on: vi.fn(), send: vi.fn(), id: windows.length + 1 },
      isDestroyed: () => false, destroy: vi.fn(), once: vi.fn(),
      on: vi.fn((event: string, fn: (...args: any[]) => void) => { listeners.set(event, fn); }),
    };
    windows.push(win);
    return win;
  };
  return {
    handlers, appHandlers, windows, makeWin,
    main: { current: null as any },
    mainClosed: new Set<() => void>(),
    mainOpened: new Set<() => void>(),
    engine: { reset: vi.fn(), close: vi.fn(), openStt: vi.fn(async () => ({})), openTts: vi.fn(async () => ({})), stopStt: vi.fn(), sttReady: true, ttsReady: true },
    loadPage: vi.fn(async (..._args: unknown[]) => {}),
    settings: { onboarded: true, lang: 'ja', call: { micOnAtStart: false, stt: 'auto', micId: '', speakerId: '', barge: true } },
  };
});

vi.mock('electron', () => ({
  app: {
    once: vi.fn((event: string, fn: (...args: any[]) => void) => { fake.appHandlers.set(event, fn); }),
    on: vi.fn((event: string, fn: (...args: any[]) => void) => { fake.appHandlers.set(event, fn); }),
  },
  BrowserWindow: class { constructor() { return fake.makeWin(); } },
  systemPreferences: { getMediaAccessStatus: () => 'granted', askForMediaAccess: async () => true },
}));
vi.mock('../../../src/main/agents', () => ({ sendTurn: vi.fn(), subscribeStream: () => () => {} }));
vi.mock('../../../src/main/app-ipc', () => ({ setAppState: vi.fn(), getAppState: () => ({ off: false, state: 'on', where: null }) }));
vi.mock('../../../src/main/computer', () => ({ answerHandoffByVoice: () => false }));
vi.mock('../../../src/main/content/pleiad-host', () => ({ sendWithNotes: vi.fn() }));
vi.mock('../../../src/main/stop-all', () => ({ registerStopHandler: vi.fn() }));
vi.mock('../../../src/main/ipc/handle', () => ({
  handle: (channel: string, fn: (req: any, e: any) => unknown) => fake.handlers.set(channel, fn),
  broadcast: vi.fn(), sendTo: vi.fn(),
}));
vi.mock('../../../src/main/store/settings', () => ({ loadSettings: () => fake.settings }));
vi.mock('../../../src/main/windows/main-window', () => ({
  getMainWindow: () => fake.main.current,
  onMainClosed: (fn: () => void) => { fake.mainClosed.add(fn); return () => fake.mainClosed.delete(fn); },
  onMainOpened: (fn: () => void) => { fake.mainOpened.add(fn); return () => fake.mainOpened.delete(fn); },
}));
vi.mock('../../../src/main/windows/pages', () => ({ loadPage: (...args: unknown[]) => fake.loadPage(...args), secureWebPreferences: () => ({}) }));
vi.mock('../../../src/main/voice/downloads', () => ({ onModelsReady: () => () => {}, startVoiceDownload: vi.fn(async () => {}) }));
vi.mock('../../../src/main/voice/engines', () => ({ Engines: class { constructor() { return fake.engine; } } }));
vi.mock('../../../src/main/voice/listening', () => ({ listen: vi.fn(() => ({ close: vi.fn(), push: vi.fn() })) }));
vi.mock('../../../src/main/voice/vad', () => ({ createSpeechDetector: vi.fn(), closeVad: vi.fn() }));
vi.mock('../../../src/main/voice/voice-profile', () => ({
  speakerGate: () => ({ registered: () => false, score: async () => null }), profileStatus: () => ({ registered: false }),
  onProfileChange: () => () => {}, prepareEnroll: vi.fn(), enrollProfile: vi.fn(), forgetProfile: vi.fn(), updateProfile: vi.fn(), closeProfileParts: vi.fn(),
}));
vi.mock('../../../src/main/voice/preview', () => ({ registerPreviews: () => () => false }));
vi.mock('../../../src/main/voice/reply', () => ({ replies: () => ({ stop: vi.fn(), queued: false, playing: false, pending: false, meter: vi.fn(), playback: vi.fn() }) }));
vi.mock('../../../src/main/voice/requests', () => ({
  voiceRequests: () => ({ reset: vi.fn(), start: vi.fn(), discard: vi.fn(), caption: () => '', submit: vi.fn(), stop: vi.fn(), stream: vi.fn(), track: vi.fn(), playback: vi.fn() }),
}));

const { registerVoice, onVoiceReady } = await import('../../../src/main/voice/index');

beforeEach(() => {
  vi.clearAllMocks();
  fake.handlers.clear();
  fake.appHandlers.clear();
  fake.mainClosed.clear();
  fake.mainOpened.clear();
  fake.windows.length = 0;
  fake.main.current = { isDestroyed: () => false, once: vi.fn() };
});

it('終了（before-quit）では声の窓を壊さず、本当に終わるとき（will-quit）だけ閉じる', () => {
  registerVoice();
  expect(fake.windows).toHaveLength(1);
  expect(fake.appHandlers.has('before-quit')).toBe(false);
  expect(fake.appHandlers.has('will-quit')).toBe(true);
  fake.appHandlers.get('will-quit')!();
  expect(fake.windows[0].destroy).toHaveBeenCalled();
  expect(fake.engine.close).toHaveBeenCalled();
});

it('本体の窓が残っているのに声の窓が閉じられたら、開き直して聞き取りを続けられるようにする', async () => {
  registerVoice();
  const first = fake.windows[0];
  first.listeners.get('closed')!();
  expect(fake.engine.reset).toHaveBeenCalled();
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(fake.windows).toHaveLength(2);
  expect(fake.loadPage).toHaveBeenCalledTimes(2);
});

it('本体の窓も無くなったときは開き直さない（本体の窓が開き直されたときに開く）', async () => {
  registerVoice();
  fake.main.current = null;
  fake.windows[0].listeners.get('closed')!();
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(fake.windows).toHaveLength(1);
  fake.main.current = { isDestroyed: () => false, once: vi.fn() };
  for (const fn of fake.mainOpened) fn();
  expect(fake.windows).toHaveLength(2);
});

it('本体の窓が閉じられたら、見えない声の窓だけで録音を続けないよう一緒に閉じる', () => {
  registerVoice();
  const first = fake.windows[0];
  fake.main.current = null;   // 本体の窓の closed は、窓を空にしてから知らせる
  for (const fn of fake.mainClosed) fn();
  expect(first.destroy).toHaveBeenCalled();
});

it('本体の窓が開き直されたら、閉じていた声の窓も開く', () => {
  registerVoice();
  const first = fake.windows[0];
  fake.main.current = null;
  for (const fn of fake.mainClosed) fn();
  first.listeners.get('closed')!();
  expect(fake.windows).toHaveLength(1);
  fake.main.current = { isDestroyed: () => false, once: vi.fn() };
  for (const fn of fake.mainOpened) fn();
  expect(fake.windows).toHaveLength(2);
});

it('描画のプロセスが落ちたら窓を壊し、開き直す', async () => {
  registerVoice();
  const first = fake.windows[0];
  const gone = first.webContents.on.mock.calls.find(([event]: [string]) => event === 'render-process-gone')?.[1];
  expect(gone).toBeTypeOf('function');
  gone();
  expect(first.destroy).toHaveBeenCalled();
  first.listeners.get('closed')!();
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(fake.windows).toHaveLength(2);
});

it('声の窓が読み込みを終えるたびに onVoiceReady の受け手を呼ぶ（議事録が録音の入口を送り直す）', async () => {
  const ready = vi.fn();
  const off = onVoiceReady(ready);
  try {
    registerVoice();
    const fire = (w: any) => { for (const [ev, fn] of w.webContents.on.mock.calls) if (ev === 'did-finish-load') fn(); };
    fire(fake.windows[0]);
    expect(ready).toHaveBeenCalledTimes(1);
    // 落ちて開き直した窓でも呼ぶ
    fake.windows[0].listeners.get('closed')!();
    await new Promise((resolve) => setTimeout(resolve, 400));
    fire(fake.windows[1]);
    expect(ready).toHaveBeenCalledTimes(2);
  } finally { off(); }
});
