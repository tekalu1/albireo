import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  handlers: new Map<string, (e: unknown, req: unknown) => unknown>(),
  open: vi.fn(async (_url: string) => {}),
  ask: vi.fn(async (_kind: string) => true),
  trusted: vi.fn((_prompt: boolean) => true),
  media: vi.fn((kind: string) => kind === 'microphone' ? 'denied' : 'granted'),
  find: vi.fn((_name: string): string | undefined => '/opt/homebrew/bin/claude'),
  helperPerms: vi.fn(async (): Promise<{ screen: boolean; accessibility: boolean } | null> => null),
  helperRequest: vi.fn(async (_which: string) => true),
}));

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getAppPath: () => tmpdir(), getGPUInfo: async () => ({}), focus: vi.fn(), once: vi.fn(), on: vi.fn() },
  shell: { openExternal: fake.open },
  systemPreferences: {
    isTrustedAccessibilityClient: fake.trusted,
    getMediaAccessStatus: fake.media,
    askForMediaAccess: fake.ask,
  },
  BrowserWindow: class { static getAllWindows = () => []; static fromWebContents = () => null; isDestroyed = () => true; },
  ipcMain: { handle: (channel: string, fn: (e: unknown, req: unknown) => unknown) => fake.handlers.set(channel, fn) },
  safeStorage: { isEncryptionAvailable: () => false },
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 100, height: 100 } }) },
}));
vi.mock('../../../src/main/store/settings', () => ({
  loadSettings: () => ({ onboarded: true, agents: [] }),
  saveSettings: (p: unknown) => p,
}));
vi.mock('../../../src/main/agents/claude-path', () => ({ findExecutable: fake.find }));
vi.mock('../../../src/main/computer/platform/darwin', () => ({
  macHelperPermissions: fake.helperPerms,
  requestMacHelperPermission: fake.helperRequest,
}));

const { registerSettings } = await import('../../../src/main/settings/index');

const original = Object.getOwnPropertyDescriptor(process, 'platform')!;
const call = (channel: string, req?: unknown) => fake.handlers.get(channel)!({}, req);

beforeEach(() => {
  process.env.ALBIREO_SMOKE_DIR = '1';
  fake.handlers.clear();
  vi.clearAllMocks();
  fake.media.mockImplementation((kind: string) => kind === 'microphone' ? 'denied' : 'granted');
  fake.find.mockReturnValue('/opt/homebrew/bin/claude');
  fake.helperPerms.mockResolvedValue(null);
  fake.helperRequest.mockResolvedValue(true);
  registerSettings();
});

afterEach(() => {
  delete process.env.ALBIREO_SMOKE_DIR;
  Object.defineProperty(process, 'platform', original);
});

const flush = () => new Promise((r) => setTimeout(r, 0));

it('Mac 以外では許可はすべて true で、Mac の許可の画面を開かず、ヘルパーも起こさない', async () => {
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
  await expect(call('settings:macPerms')).resolves.toEqual({ acc: true, scr: true, mic: true });
  call('settings:openMacPerm', { k: 'mic' });
  expect(fake.open).not.toHaveBeenCalled();
  expect(fake.ask).not.toHaveBeenCalled();
  expect(fake.helperPerms).not.toHaveBeenCalled();
  expect(fake.helperRequest).not.toHaveBeenCalled();
});

it('Mac ではヘルパーが無いとき、本体のアクセシビリティ・画面収録・マイクの許可を返す', async () => {
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
  await expect(call('settings:macPerms')).resolves.toEqual({ acc: true, scr: true, mic: false });
  fake.media.mockReturnValue('granted');
  await expect(call('settings:macPerms')).resolves.toEqual({ acc: true, scr: true, mic: true });
  expect(fake.media).toHaveBeenCalledWith('screen');
  expect(fake.media).toHaveBeenCalledWith('microphone');
});

it('Mac ではアクセシビリティと画面収録はヘルパーの答えを正とし、本体が許可済みでも未許可を返す', async () => {
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
  fake.helperPerms.mockResolvedValue({ screen: false, accessibility: false });
  await expect(call('settings:macPerms')).resolves.toEqual({ acc: false, scr: false, mic: false });
  // 本体の画面収録・アクセシビリティは見ない（マイクだけ本体）
  expect(fake.trusted).not.toHaveBeenCalled();
  expect(fake.media).not.toHaveBeenCalledWith('screen');
  fake.helperPerms.mockResolvedValue({ screen: true, accessibility: false });
  fake.trusted.mockReturnValue(false);
  await expect(call('settings:macPerms')).resolves.toEqual({ acc: false, scr: true, mic: false });
  fake.helperPerms.mockResolvedValue({ screen: true, accessibility: true });
  await expect(call('settings:macPerms')).resolves.toEqual({ acc: true, scr: true, mic: false });
  fake.trusted.mockReturnValue(true);
});

it('Mac の許可の画面は、マイクならマイクの設定を開き、許可も求める', () => {
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
  call('settings:openMacPerm', { k: 'mic' });
  expect(fake.ask).toHaveBeenCalledWith('microphone');
  expect(fake.helperRequest).not.toHaveBeenCalled();
  expect(fake.open).toHaveBeenLastCalledWith('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone');
  expect(fake.ask).toHaveBeenCalledTimes(1);
});

it('アクセシビリティはヘルパーから求め、ヘルパーが答えれば本体では求めない', async () => {
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
  call('settings:openMacPerm', { k: 'acc' });
  expect(fake.helperRequest).toHaveBeenCalledWith('accessibility');
  expect(fake.open).toHaveBeenLastCalledWith('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
  await flush();
  expect(fake.trusted).not.toHaveBeenCalled();
});

it('アクセシビリティはヘルパーが無い・答えないとき、本体で求める', async () => {
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
  fake.helperRequest.mockResolvedValue(false);
  call('settings:openMacPerm', { k: 'acc' });
  await flush();
  expect(fake.trusted).toHaveBeenCalledWith(true);
  expect(fake.open).toHaveBeenLastCalledWith('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
});

it('画面収録はペインを開くだけでなく、ヘルパーから CGRequestScreenCaptureAccess を求める', () => {
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
  call('settings:openMacPerm', { k: 'scr' });
  expect(fake.helperRequest).toHaveBeenCalledWith('screen');
  expect(fake.open).toHaveBeenLastCalledWith('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
  expect(fake.ask).not.toHaveBeenCalled();
});

it('Mac では claude を PATH ではなく、よくある場所とログインシェルの PATH から探す', async () => {
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
  await expect(call('onboarding:detectAgents')).resolves.toEqual([
    { kind: 'claude-code', found: true, path: '/opt/homebrew/bin/claude' },
  ]);
  expect(fake.find).toHaveBeenCalledWith('claude');
  fake.find.mockReturnValue(undefined);
  await expect(call('onboarding:detectAgents')).resolves.toEqual([{ kind: 'claude-code', found: false }]);
});
