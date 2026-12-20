import { beforeEach, expect, it, vi } from 'vitest';

// 前の返事の読み上げが、次の頼みの途中で鳴り終わったとき、待機（on / muted）に戻さない（戻すと作業中なのに ■ が消える）
const fake = vi.hoisted(() => {
  const handlers = new Map<string, (req: any, e: any) => unknown>();
  const win = {
    webContents: { on: vi.fn(), send: vi.fn(), id: 1 },
    isDestroyed: () => false, destroy: vi.fn(), once: vi.fn(), on: vi.fn(),
  };
  return {
    handlers, win,
    setAppState: vi.fn(),
    activity: undefined as ((playing: boolean) => void) | undefined,
    stream: undefined as ((event: any) => void) | undefined,
    settings: { onboarded: true, call: { micOnAtStart: false, stt: 'auto', micId: '', speakerId: '', barge: true }, lang: 'ja' },
  };
});

vi.mock('electron', () => ({
  app: { once: vi.fn(), on: vi.fn() },
  BrowserWindow: class { constructor() { return fake.win; } },
  systemPreferences: { getMediaAccessStatus: () => 'granted', askForMediaAccess: async () => true },
}));
vi.mock('../../../src/main/agents', () => ({ sendTurn: vi.fn(), subscribeStream: (fn: (event: any) => void) => { fake.stream = fn; return () => {}; } }));
vi.mock('../../../src/main/app-ipc', () => ({ setAppState: fake.setAppState, getAppState: () => ({ off: false, state: 'on', where: null }) }));
vi.mock('../../../src/main/stop-all', () => ({ registerStopHandler: vi.fn() }));
vi.mock('../../../src/main/ipc/handle', () => ({
  handle: (channel: string, fn: (req: any, e: any) => unknown) => fake.handlers.set(channel, fn),
  broadcast: vi.fn(), sendTo: vi.fn(),
}));
vi.mock('../../../src/main/store/settings', () => ({ loadSettings: () => fake.settings }));
vi.mock('../../../src/main/windows/main-window', () => ({ getMainWindow: () => null, onMainClosed: () => () => {}, onMainOpened: () => () => {} }));
vi.mock('../../../src/main/windows/pages', () => ({ loadPage: vi.fn(async () => {}), secureWebPreferences: () => ({}) }));
vi.mock('../../../src/main/voice/downloads', () => ({ onModelsReady: () => () => {}, startVoiceDownload: vi.fn(async () => {}) }));
vi.mock('../../../src/main/voice/engines', () => ({
  Engines: class { sttReady = true; ttsReady = true; openStt = vi.fn(async () => ({})); openTts = vi.fn(async () => ({})); stopStt = vi.fn(); reset = vi.fn(); close = vi.fn(); },
}));
vi.mock('../../../src/main/voice/listening', () => ({ listen: vi.fn(() => ({ close: vi.fn(), push: vi.fn() })) }));
vi.mock('../../../src/main/voice/vad', () => ({ createSpeechDetector: vi.fn(), closeVad: vi.fn() }));
vi.mock('../../../src/main/voice/voice-profile', () => ({
  speakerGate: () => ({ registered: () => false, score: async () => null }), profileStatus: () => ({ registered: false }),
  onProfileChange: () => () => {}, prepareEnroll: vi.fn(), enrollProfile: vi.fn(), forgetProfile: vi.fn(), updateProfile: vi.fn(), closeProfileParts: vi.fn(),
}));
vi.mock('../../../src/main/voice/preview', () => ({ registerPreviews: () => () => false }));
vi.mock('../../../src/main/voice/reply', () => ({
  replies: (_engine: unknown, _settings: unknown, callbacks: { activity: (playing: boolean) => void }) => {
    fake.activity = callbacks.activity;
    return { stop: vi.fn(), queued: false, playing: false, pending: false, meter: vi.fn(), playback: vi.fn() };
  },
}));
vi.mock('../../../src/main/voice/requests', () => ({
  voiceRequests: () => ({ reset: vi.fn(), hold: vi.fn(), discard: vi.fn(), caption: () => '', submit: vi.fn(), stop: vi.fn(), stream: vi.fn(), playback: vi.fn() }),
}));

const { registerVoice } = await import('../../../src/main/voice/index');

beforeEach(() => {
  vi.clearAllMocks();
  fake.handlers.clear();
  registerVoice();
  fake.handlers.get('voice:sync')!({ off: false }, { sender: fake.win.webContents });
});

it('次の頼みが走っている間に読み上げが鳴り終わったら「考えています」に戻し、頼みが終わった後なら待機に戻す', () => {
  fake.activity!(true);
  expect(fake.setAppState).toHaveBeenLastCalledWith({ state: 'speaking', where: null });
  fake.stream!({ type: 'start', turnId: 't2', agentId: 'a' });
  fake.activity!(false);
  expect(fake.setAppState).toHaveBeenLastCalledWith({ state: 'thinking', where: null });
  fake.stream!({ type: 'end', turnId: 't2', text: '' });
  fake.activity!(false);
  expect(fake.setAppState).toHaveBeenLastCalledWith({ state: 'muted', where: null });
});
