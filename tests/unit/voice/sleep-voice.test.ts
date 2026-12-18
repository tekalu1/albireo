import { beforeEach, expect, it, vi } from 'vitest';

// 待機中の声の「休んで」（app:sleep）。作業中・読み上げ中は AI への指示として送る。
const fake = vi.hoisted(() => {
  const handlers = new Map<string, (req: any, e: any) => unknown>();
  const win = {
    webContents: { on: vi.fn(), send: vi.fn(), id: 1 },
    isDestroyed: () => false, destroy: vi.fn(), once: vi.fn(), on: vi.fn(),
  };
  return {
    handlers, win,
    callbacks: undefined as undefined | { transcript(text: string, final: boolean): void },
    stream: undefined as undefined | ((event: any) => void),
    replyPending: false,
    submit: vi.fn(() => true),
    broadcast: vi.fn(),
    setAppState: vi.fn(),
    settings: { onboarded: true, lang: 'ja', call: { micOnAtStart: true, stt: 'auto', micId: '', speakerId: '', barge: true } },
  };
});

vi.mock('electron', () => ({
  app: { once: vi.fn() },
  BrowserWindow: class { constructor() { return fake.win; } },
  systemPreferences: { getMediaAccessStatus: () => 'granted', askForMediaAccess: async () => true },
}));
vi.mock('../../../src/main/agents', () => ({ sendTurn: vi.fn(), subscribeStream: (fn: (event: any) => void) => { fake.stream = fn; return () => {}; } }));
vi.mock('../../../src/main/app-ipc', () => ({ setAppState: fake.setAppState }));
vi.mock('../../../src/main/computer', () => ({ answerHandoffByVoice: () => false }));
vi.mock('../../../src/main/content/pleiad-host', () => ({ sendWithNotes: vi.fn() }));
vi.mock('../../../src/main/stop-all', () => ({ registerStopHandler: vi.fn() }));
vi.mock('../../../src/main/ipc/handle', () => ({
  handle: (channel: string, fn: (req: any, e: any) => unknown) => fake.handlers.set(channel, fn),
  broadcast: fake.broadcast, sendTo: vi.fn(),
}));
vi.mock('../../../src/main/store/settings', () => ({ loadSettings: () => fake.settings }));
vi.mock('../../../src/main/windows/main-window', () => ({ getMainWindow: () => null }));
vi.mock('../../../src/main/windows/pages', () => ({ loadPage: vi.fn(async () => {}), secureWebPreferences: () => ({}) }));
vi.mock('../../../src/main/voice/downloads', () => ({ onModelsReady: () => () => {}, startVoiceDownload: vi.fn(async () => {}) }));
vi.mock('../../../src/main/voice/engines', () => ({
  Engines: class { sttReady = true; ttsReady = true; openStt = vi.fn(async () => ({})); openTts = vi.fn(async () => ({})); stopStt = vi.fn(); close = vi.fn(); },
}));
vi.mock('../../../src/main/voice/listening', () => ({
  listen: vi.fn((_engine: unknown, _lang: unknown, callbacks: { transcript(text: string, final: boolean): void }) => {
    fake.callbacks = callbacks;
    return { close: vi.fn(), push: vi.fn() };
  }),
}));
vi.mock('../../../src/main/voice/preview', () => ({ registerPreviews: () => () => false }));
vi.mock('../../../src/main/voice/reply', () => ({
  replies: () => ({
    stop: vi.fn(), queued: false, playing: false, meter: vi.fn(), playback: vi.fn(), stream: vi.fn(), say: vi.fn(),
    get pending() { return fake.replyPending; },
  }),
}));
vi.mock('../../../src/main/voice/requests', () => ({
  voiceRequests: () => ({
    reset: vi.fn(), start: vi.fn(), discard: vi.fn(), stop: vi.fn(), stream: vi.fn(), playback: vi.fn(),
    caption: (text: string) => text, submit: fake.submit,
  }),
}));

const { registerVoice } = await import('../../../src/main/voice/index');

beforeEach(async () => {
  vi.clearAllMocks();
  fake.handlers.clear();
  fake.callbacks = undefined;
  fake.replyPending = false;
  registerVoice();
  fake.handlers.get('voice:sync')!({ off: false }, { sender: fake.win.webContents });
  await vi.waitFor(() => expect(fake.callbacks).toBeDefined());
});

it('待機中に「休んで」と言われたら AI に送らず、休ませる合図を流す', () => {
  fake.callbacks!.transcript('休んで', true);
  expect(fake.broadcast).toHaveBeenCalledWith('app:sleep', { from: 'voice' });
  expect(fake.submit).not.toHaveBeenCalled();
});

it('作業中の「休んで」は指示として AI に送る', () => {
  fake.stream!({ type: 'start', turnId: 't1', agentId: 'a' });
  fake.callbacks!.transcript('休んで', true);
  expect(fake.broadcast).not.toHaveBeenCalledWith('app:sleep', expect.anything());
  expect(fake.submit).toHaveBeenCalledWith('休んで');
});

it('読み上げ中の「おやすみ」は指示として AI に送る', () => {
  fake.replyPending = true;
  fake.callbacks!.transcript('おやすみ', true);
  expect(fake.broadcast).not.toHaveBeenCalledWith('app:sleep', expect.anything());
  expect(fake.submit).toHaveBeenCalledWith('おやすみ');
});
