import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => {
  const handlers = new Map<string, (req: any, e: any) => unknown>();
  const win = {
    webContents: { on: vi.fn(), send: vi.fn(), id: 1 },
    isDestroyed: () => false, destroy: vi.fn(), once: vi.fn(), on: vi.fn(),
  };
  return {
    handlers, win,
    broadcast: vi.fn(), listen: vi.fn(() => ({ close: vi.fn(), push: vi.fn() })),
    openStt: vi.fn(async () => ({})), openTts: vi.fn(async () => ({})),
    startVoiceDownload: vi.fn(() => new Promise<void>(() => {})),
    ask: vi.fn(async (_kind: string) => true),
    status: vi.fn((_kind: string): string => 'denied'),
    settings: { onboarded: true, call: { micOnAtStart: true, stt: 'auto', micId: '', speakerId: '', barge: true }, lang: 'ja' },
  };
});

vi.mock('electron', () => ({
  app: { once: vi.fn(), on: vi.fn() },
  BrowserWindow: class { constructor() { return fake.win; } },
  systemPreferences: {
    getMediaAccessStatus: fake.status,
    askForMediaAccess: fake.ask,
  },
}));
vi.mock('../../../src/main/agents', () => ({ sendTurn: vi.fn(), subscribeStream: () => () => {} }));
vi.mock('../../../src/main/app-ipc', () => ({ setAppState: vi.fn(), getAppState: () => ({ off: false, state: 'on', where: null }) }));
vi.mock('../../../src/main/stop-all', () => ({ registerStopHandler: vi.fn() }));
vi.mock('../../../src/main/ipc/handle', () => ({
  handle: (channel: string, fn: (req: any, e: any) => unknown) => fake.handlers.set(channel, fn),
  broadcast: fake.broadcast, sendTo: vi.fn(),
}));
vi.mock('../../../src/main/store/settings', () => ({ loadSettings: () => fake.settings }));
vi.mock('../../../src/main/windows/main-window', () => ({ getMainWindow: () => null, onMainClosed: () => () => {}, onMainOpened: () => () => {} }));
vi.mock('../../../src/main/windows/pages', () => ({ loadPage: vi.fn(async () => {}), secureWebPreferences: () => ({}) }));
vi.mock('../../../src/main/voice/downloads', () => ({ onModelsReady: () => () => {}, startVoiceDownload: fake.startVoiceDownload }));
vi.mock('../../../src/main/voice/engines', () => ({
  Engines: class { sttReady = true; ttsReady = true; openStt = fake.openStt; openTts = fake.openTts; stopStt = vi.fn(); reset = vi.fn(); close = vi.fn(); },
}));
vi.mock('../../../src/main/voice/listening', () => ({ listen: fake.listen }));
vi.mock('../../../src/main/voice/vad', () => ({ createSpeechDetector: vi.fn(), closeVad: vi.fn() }));
vi.mock('../../../src/main/voice/voice-profile', () => ({
  speakerGate: () => ({ registered: () => false, score: async () => null }), profileStatus: () => ({ registered: false }),
  onProfileChange: () => () => {}, prepareEnroll: vi.fn(), enrollProfile: vi.fn(), forgetProfile: vi.fn(), updateProfile: vi.fn(), closeProfileParts: vi.fn(),
}));
vi.mock('../../../src/main/voice/preview', () => ({ registerPreviews: () => () => false }));
vi.mock('../../../src/main/voice/reply', () => ({
  replies: () => ({ stop: vi.fn(), queued: false, playing: false, pending: false, meter: vi.fn(), playback: vi.fn() }),
}));
vi.mock('../../../src/main/voice/requests', () => ({
  voiceRequests: () => ({ reset: vi.fn(), hold: vi.fn(), discard: vi.fn(), caption: () => ({}), submit: vi.fn(), stop: vi.fn(), stream: vi.fn(), playback: vi.fn() }),
}));

const { registerVoice } = await import('../../../src/main/voice/index');

const original = Object.getOwnPropertyDescriptor(process, 'platform')!;
const setPlatform = (value: NodeJS.Platform) => Object.defineProperty(process, 'platform', { value, configurable: true });
const sync = () => fake.handlers.get('voice:sync')!({ off: false }, { sender: fake.win.webContents });
const flush = () => new Promise(r => setTimeout(r, 0));

beforeEach(() => {
  vi.clearAllMocks();
  fake.handlers.clear();
  fake.status.mockReturnValue('denied');
  fake.ask.mockResolvedValue(true);
  registerVoice();
});
afterEach(() => { Object.defineProperty(process, 'platform', original); });

it('Mac でマイクが未許可なら許可を求め、断られたら文字起こしを始めず案内を出す', async () => {
  setPlatform('darwin');
  fake.ask.mockResolvedValue(false);
  sync();
  await flush();
  expect(fake.ask).toHaveBeenCalledWith('microphone');
  expect(fake.openStt).not.toHaveBeenCalled();
  expect(fake.listen).not.toHaveBeenCalled();
  expect(fake.broadcast).toHaveBeenCalledWith('voice:issue', { key: 'voice.mic.denied' });
});

it('Mac で許可されたら文字起こしを始める', async () => {
  setPlatform('darwin');
  sync();
  await flush();
  expect(fake.ask).toHaveBeenCalledWith('microphone');
  expect(fake.openStt).toHaveBeenCalledTimes(1);
  expect(fake.listen).toHaveBeenCalledTimes(1);
});

it('Mac ですでに許可済みなら尋ねずに始める', async () => {
  setPlatform('darwin');
  fake.status.mockReturnValue('granted');
  sync();
  await flush();
  expect(fake.ask).not.toHaveBeenCalled();
  expect(fake.openStt).toHaveBeenCalledTimes(1);
});

it('Windows では今のまま尋ねずに始める', async () => {
  setPlatform('win32');
  sync();
  await flush();
  expect(fake.ask).not.toHaveBeenCalled();
  expect(fake.openStt).toHaveBeenCalledTimes(1);
});

it('文字起こしと読み上げのモデルが無ければ、取り直しを 1 本だけ始める', async () => {
  setPlatform('win32');
  fake.openStt.mockRejectedValueOnce(new Error('voice.nano.missing'));
  fake.openTts.mockRejectedValueOnce(new Error('voice.tts.missing'));
  sync();
  await flush();
  await flush();
  expect(fake.startVoiceDownload).toHaveBeenCalledTimes(1);
  expect(fake.startVoiceDownload).toHaveBeenCalledWith('stt', expect.any(Function));
  expect(fake.broadcast).toHaveBeenCalledWith('voice:issue', { key: 'voice.models.downloading', percent: 0 });
});

it('聞き取りの開始に失敗しても、マイクが入ったままなら自動で開き直す', async () => {
  setPlatform('darwin');
  fake.status.mockReturnValue('granted');
  vi.useFakeTimers();
  try {
    fake.openStt.mockRejectedValueOnce(new Error('voice.worker.failed'));
    sync();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.openStt).toHaveBeenCalledTimes(1);
    expect(fake.listen).not.toHaveBeenCalled();
    expect(fake.broadcast).toHaveBeenCalledWith('voice:issue', { key: 'voice.stt.unavailable' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(fake.openStt).toHaveBeenCalledTimes(2);
    expect(fake.openTts).toHaveBeenCalledTimes(1);
    expect(fake.ask).not.toHaveBeenCalled();
    expect(fake.listen).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});

it('マイクを切ったら、失敗した開始の自動の開き直しは止める', async () => {
  setPlatform('win32');
  vi.useFakeTimers();
  try {
    fake.openStt.mockRejectedValueOnce(new Error('voice.worker.failed'));
    sync();
    await vi.advanceTimersByTimeAsync(0);
    fake.handlers.get('voice:setMic')!({ on: false }, { sender: {} });
    await vi.advanceTimersByTimeAsync(10000);
    expect(fake.openStt).toHaveBeenCalledTimes(1);
    expect(fake.listen).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it('開始に失敗し続けても自動で開き直すのは4回まで', async () => {
  setPlatform('darwin');
  fake.status.mockReturnValue('granted');
  vi.useFakeTimers();
  try {
    fake.openStt.mockRejectedValue(new Error('voice.worker.failed'));
    sync();
    await vi.advanceTimersByTimeAsync(120000);
    expect(fake.openStt).toHaveBeenCalledTimes(5);
    expect(fake.listen).not.toHaveBeenCalled();
  } finally {
    fake.openStt.mockResolvedValue({});
    vi.useRealTimers();
  }
});
