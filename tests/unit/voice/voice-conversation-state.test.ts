// 声の会話の状態（src/main/voice/index.ts）：割り込みオフ・モデル切替・休止中の読み直し・窓の喪失・聞き取り後の状態・止めている間の出来事
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => {
  const handlers = new Map<string, (req: any, e: any) => unknown>();
  const sent: { channel: string; payload: any }[] = [];
  const winListeners = new Map<string, (...args: any[]) => void>();
  const state: any = {
    handlers, sent, winListeners,
    appOff: false,
    settings: { onboarded: true, lang: 'ja', call: { micOnAtStart: true, stt: 'auto', micId: '', speakerId: '', barge: true } },
    setAppState: vi.fn(),
    broadcast: vi.fn(),
    sendTo: vi.fn((_w: any, channel: string, payload: any) => { sent.push({ channel, payload }); }),
    listenCalls: [] as any[],
    engine: {
      sttReady: true, ttsReady: true, wantsModelDownload: false,
      openStt: vi.fn(async () => ({})), openTts: vi.fn(async () => ({})),
      stopStt: vi.fn(), reset: vi.fn(), close: vi.fn(),
    },
    modelsReady: undefined as undefined | (() => void),
    stream: undefined as undefined | ((event: any) => void),
    activity: undefined as undefined | ((playing: boolean) => void),
    submit: vi.fn(() => true),
    handoff: vi.fn(() => false),
    say: vi.fn(async (_text: string) => true),
    reply: undefined as any,
    requests: undefined as any,
  };
  state.win = {
    webContents: { on: vi.fn(), send: vi.fn(), id: 1 },
    isDestroyed: () => false, destroy: vi.fn(), once: vi.fn(),
    on: vi.fn((event: string, fn: (...args: any[]) => void) => { winListeners.set(event, fn); }),
  };
  state.reply = {
    playing: false, pending: false, queued: false,
    stop: vi.fn(() => {
      const was = state.reply.playing || state.reply.pending;
      state.reply.playing = false; state.reply.pending = false; state.reply.queued = false;
      if (was) state.activity?.(false);
    }),
    interrupt: vi.fn(), meter: vi.fn(), stream: vi.fn(),
    say: vi.fn((text: string) => {
      state.reply.pending = true;
      return Promise.resolve(state.say(text)).then((done: boolean) => {
        if (done) { state.reply.pending = false; state.activity?.(false); }
        return done;
      });
    }),
  };
  state.requests = {
    reset: vi.fn(), hold: vi.fn(), discard: vi.fn(), stop: vi.fn(),
    submit: vi.fn((text: string) => state.submit(text)),
    stream: vi.fn(), track: vi.fn(),
    get turn() { return 'turn-1'; },
  };
  return state;
});

vi.mock('electron', () => ({
  app: { once: vi.fn(), on: vi.fn() },
  BrowserWindow: class { constructor() { return fake.win; } },
  systemPreferences: { getMediaAccessStatus: () => 'granted', askForMediaAccess: async () => true },
}));
vi.mock('../../../src/main/agents', () => ({
  sendTurn: vi.fn(),
  subscribeStream: (fn: (event: any) => void) => { fake.stream = fn; return () => {}; },
}));
vi.mock('../../../src/main/app-ipc', () => ({
  setAppState: fake.setAppState,
  getAppState: () => ({ off: fake.appOff, state: fake.appOff ? 'off' : 'on', where: null }),
}));
vi.mock('../../../src/main/computer', () => ({ answerHandoffByVoice: (text: string) => fake.handoff(text) }));
vi.mock('../../../src/main/content/pleiad-host', () => ({ sendWithNotes: vi.fn(() => ({ turnId: 'turn-1' })) }));
vi.mock('../../../src/main/stop-all', () => ({ registerStopHandler: vi.fn() }));
vi.mock('../../../src/main/ipc/handle', () => ({
  handle: (channel: string, fn: (req: any, e: any) => unknown) => fake.handlers.set(channel, fn),
  broadcast: fake.broadcast, sendTo: fake.sendTo,
}));
vi.mock('../../../src/main/store/settings', () => ({ loadSettings: () => fake.settings }));
vi.mock('../../../src/main/windows/main-window', () => ({ getMainWindow: () => null, onMainClosed: () => () => {}, onMainOpened: () => () => {} }));
vi.mock('../../../src/main/windows/pages', () => ({ loadPage: vi.fn(async () => {}), secureWebPreferences: () => ({}) }));
vi.mock('../../../src/main/voice/downloads', () => ({
  onModelsReady: (fn: () => void) => { fake.modelsReady = fn; return () => {}; },
  startVoiceDownload: vi.fn(async () => {}),
}));
vi.mock('../../../src/main/voice/engines', () => ({ Engines: class { constructor() { return fake.engine; } } }));
vi.mock('../../../src/main/voice/listening', () => ({
  listen: vi.fn((_engine: unknown, _lang: unknown, callbacks: unknown) => {
    const input = { close: vi.fn(), push: vi.fn(), callbacks: callbacks as any };
    fake.listenCalls.push(input);
    return input;
  }),
}));
vi.mock('../../../src/main/voice/vad', () => ({ createSpeechDetector: vi.fn(), closeVad: vi.fn() }));
vi.mock('../../../src/main/voice/voice-profile', () => ({
  speakerGate: () => ({ registered: () => false, score: async () => null }), profileStatus: () => ({ registered: false }),
  onProfileChange: () => () => {}, prepareEnroll: vi.fn(), enrollProfile: vi.fn(), forgetProfile: vi.fn(), updateProfile: vi.fn(), closeProfileParts: vi.fn(),
}));
vi.mock('../../../src/main/voice/preview', () => ({ registerPreviews: () => () => false }));
vi.mock('../../../src/main/voice/reply', () => ({
  replies: (_engine: unknown, _settings: unknown, output: { activity: (playing: boolean) => void }) => {
    fake.activity = output.activity;
    return fake.reply;
  },
}));
vi.mock('../../../src/main/voice/requests', () => ({ voiceRequests: () => fake.requests }));

const { registerVoice, setNotesBusy } = await import('../../../src/main/voice/index');

const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const currentInput = () => fake.listenCalls.at(-1)!;
const sync = () => fake.handlers.get('voice:sync')!({ off: false }, { sender: fake.win.webContents });
const currentEpoch = () => fake.sent.filter((x: any) => x.channel === 'voice:capture').at(-1)!.payload.epoch;

beforeEach(async () => {
  vi.clearAllMocks();
  fake.handlers.clear();
  fake.sent.length = 0;
  fake.winListeners.clear();
  fake.listenCalls.length = 0;
  fake.appOff = false;
  fake.settings = { onboarded: true, lang: 'ja', call: { micOnAtStart: true, stt: 'auto', micId: '', speakerId: '', barge: true } };
  fake.reply.playing = false;
  fake.reply.pending = false;
  fake.reply.queued = false;
  fake.submit.mockImplementation(() => true);
  fake.handoff.mockImplementation(() => false);
  fake.say.mockImplementation(async () => true);
  fake.requests.submit.mockImplementation((text: string) => fake.submit(text));
  registerVoice();
  sync();
  await vi.waitFor(() => expect(fake.listenCalls.length).toBeGreaterThan(0));
});
afterEach(() => { vi.useRealTimers(); });

it('割り込みオフでは、合成待ちの間もマイクの音を文字起こしへ渡さない', () => {
  fake.settings.call.barge = false;
  fake.reply.pending = true;
  const input = currentInput();
  const epoch = currentEpoch();
  const send = () => fake.handlers.get('voice:input')!({ epoch, rms: 0.1, frames: [new Uint8Array([1])] }, { sender: fake.win.webContents });
  send();
  expect(input.push).not.toHaveBeenCalled();
  fake.reply.pending = false;
  send();
  expect(input.push).toHaveBeenCalledTimes(1);
});

it('裏で取得したモデルは、話しかけの途中では切り替えず、区切りがついてから替える', async () => {
  const input = currentInput();
  input.callbacks.hold();
  input.callbacks.start();
  fake.engine.stopStt.mockClear();
  fake.engine.openStt.mockClear();
  fake.modelsReady!();
  expect(fake.engine.stopStt).not.toHaveBeenCalled();
  expect(fake.engine.openStt).not.toHaveBeenCalled();
  input.callbacks.discard();
  await vi.waitFor(() => expect(fake.engine.openStt).toHaveBeenCalledTimes(1));
  expect(fake.engine.stopStt).toHaveBeenCalledTimes(1);
});

it('裏で取得したモデルは、返事の読み上げ中も切り替えず、鳴り終わってから替える', async () => {
  fake.reply.pending = true;
  fake.engine.stopStt.mockClear();
  fake.modelsReady!();
  expect(fake.engine.stopStt).not.toHaveBeenCalled();
  fake.reply.pending = false;
  fake.activity!(false);
  await vi.waitFor(() => expect(fake.engine.stopStt).toHaveBeenCalledTimes(1));
});

it('休止中に声の窓が読み直されても、マイクを起こさない', async () => {
  const before = fake.listenCalls.length;
  fake.appOff = true;
  fake.engine.openStt.mockClear();
  sync();
  await flush();
  expect(fake.listenCalls.length).toBe(before);
  expect(fake.engine.openStt).not.toHaveBeenCalled();
  fake.appOff = false;
  sync();
  await vi.waitFor(() => expect(fake.listenCalls.length).toBe(before + 1));
});

it('読み上げ中に声の窓が落ちたら、読み上げを止めて待機へ戻す', () => {
  fake.reply.playing = true;
  fake.reply.pending = true;
  fake.activity!(true);
  expect(fake.setAppState).toHaveBeenLastCalledWith({ state: 'speaking', where: null });
  fake.winListeners.get('closed')!();
  expect(fake.reply.stop).toHaveBeenCalled();
  expect(fake.setAppState).toHaveBeenLastCalledWith({ state: 'on', where: null });
});

it('聞き取りが終わったとき、作業中なら「考えています」へ戻す（待機にしない）', () => {
  fake.stream!({ type: 'start', turnId: 't1', agentId: 'a' });
  const input = currentInput();
  input.callbacks.start();
  expect(fake.setAppState).toHaveBeenLastCalledWith({ state: 'listening' });
  input.callbacks.discard();
  expect(fake.setAppState).toHaveBeenLastCalledWith({ state: 'thinking', where: null });
});

it('聞き取りのあと送らない発話でも、操作中は「操作しています」に戻す（聞き取り中のままにしない）', () => {
  fake.stream!({ type: 'start', turnId: 't1', agentId: 'a' });
  fake.stream!({ type: 'tool', turnId: 't1', name: 'left_click', phase: 'start' });
  const input = currentInput();
  input.callbacks.hold();
  input.callbacks.start();
  fake.submit.mockReturnValue(false);
  input.callbacks.transcript('うん', true);
  expect(fake.requests.submit).toHaveBeenCalledWith('うん');
  expect(fake.setAppState).toHaveBeenLastCalledWith({ state: 'operating' });
});

it('議事録の録音中に届いた終わりも追い、戻った後に作業中として残らない', async () => {
  setNotesBusy(true);
  fake.stream!({ type: 'start', turnId: 't1', agentId: 'a' });
  fake.stream!({ type: 'tool', turnId: 't1', name: 'left_click', phase: 'start' });
  fake.stream!({ type: 'end', turnId: 't1', text: '' });
  expect(fake.requests.track).toHaveBeenCalledWith(expect.objectContaining({ type: 'start' }));
  expect(fake.requests.track).toHaveBeenCalledWith(expect.objectContaining({ type: 'end' }));
  expect(fake.requests.stream).not.toHaveBeenCalled();
  setNotesBusy(false);
  await vi.waitFor(() => expect(fake.listenCalls.length).toBeGreaterThan(1));
  currentInput().callbacks.transcript('休んで', true);
  expect(fake.reply.say).toHaveBeenCalledWith('おやすみなさい');
  expect(fake.requests.submit).not.toHaveBeenCalled();
});

it('「休んで」の挨拶が 8 秒を過ぎても休む', async () => {
  vi.useFakeTimers();
  fake.say.mockImplementation(() => new Promise<boolean>(() => {}));
  currentInput().callbacks.transcript('休んで', true);
  expect(fake.reply.pending).toBe(true);
  await vi.advanceTimersByTimeAsync(8000);
  expect(fake.broadcast).toHaveBeenCalledWith('app:sleep', { from: 'voice' });
});
