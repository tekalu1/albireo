import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  handlers: new Map<string, (e: unknown, req: unknown) => unknown>(),
  open: vi.fn(async (_url: string) => {}),
  ask: vi.fn(async (_kind: string) => true),
  trusted: vi.fn((_prompt: boolean) => true),
  media: vi.fn((kind: string) => kind === 'microphone' ? 'denied' : 'granted'),
  find: vi.fn((_name: string): string | undefined => '/opt/homebrew/bin/claude'),
}));

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getAppPath: () => tmpdir(), getGPUInfo: async () => ({}), focus: vi.fn() },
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

const { registerSettings } = await import('../../../src/main/settings/index');

const original = Object.getOwnPropertyDescriptor(process, 'platform')!;
const call = (channel: string, req?: unknown) => fake.handlers.get(channel)!({}, req);

beforeEach(() => {
  process.env.ALBIREO_SMOKE_DIR = '1';
  fake.handlers.clear();
  vi.clearAllMocks();
  fake.media.mockImplementation((kind: string) => kind === 'microphone' ? 'denied' : 'granted');
  fake.find.mockReturnValue('/opt/homebrew/bin/claude');
  registerSettings();
});

afterEach(() => {
  delete process.env.ALBIREO_SMOKE_DIR;
  Object.defineProperty(process, 'platform', original);
});

it('Mac 以外では許可はすべて true で、Mac の許可の画面を開かない', () => {
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
  expect(call('settings:macPerms')).toEqual({ acc: true, scr: true, mic: true });
  call('settings:openMacPerm', { k: 'mic' });
  expect(fake.open).not.toHaveBeenCalled();
  expect(fake.ask).not.toHaveBeenCalled();
});

it('Mac ではアクセシビリティ・画面収録・マイクの許可を返す', () => {
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
  expect(call('settings:macPerms')).toEqual({ acc: true, scr: true, mic: false });
  fake.media.mockReturnValue('granted');
  expect(call('settings:macPerms')).toEqual({ acc: true, scr: true, mic: true });
  expect(fake.media).toHaveBeenCalledWith('screen');
  expect(fake.media).toHaveBeenCalledWith('microphone');
});

it('Mac の許可の画面は、マイクならマイクの設定を開き、許可も求める', () => {
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
  call('settings:openMacPerm', { k: 'mic' });
  expect(fake.ask).toHaveBeenCalledWith('microphone');
  expect(fake.open).toHaveBeenLastCalledWith('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone');
  call('settings:openMacPerm', { k: 'acc' });
  expect(fake.trusted).toHaveBeenCalledWith(true);
  expect(fake.open).toHaveBeenLastCalledWith('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
  call('settings:openMacPerm', { k: 'scr' });
  expect(fake.open).toHaveBeenLastCalledWith('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
  expect(fake.ask).toHaveBeenCalledTimes(1);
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
