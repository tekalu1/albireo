// 保存済みの鍵を復号できないとき、鍵が違う（key）ではなく unreadable として返す
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  handlers: new Map<string, (e: unknown, req: unknown) => unknown>(),
}));

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getAppPath: () => tmpdir(), getGPUInfo: async () => ({}), focus: vi.fn(), once: vi.fn(), on: vi.fn(), getLocale: () => 'ja' },
  shell: { openExternal: vi.fn() },
  systemPreferences: { isTrustedAccessibilityClient: () => true, getMediaAccessStatus: () => 'granted', askForMediaAccess: async () => true },
  BrowserWindow: class { static getAllWindows = () => []; static fromWebContents = () => null; isDestroyed = () => true; },
  ipcMain: { handle: (channel: string, fn: (e: unknown, req: unknown) => unknown) => fake.handlers.set(channel, fn) },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: () => { throw new Error('cannot decrypt'); },
  },
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 100, height: 100 } }) },
}));
vi.mock('../../../src/main/store/settings', () => ({
  loadSettings: () => ({ onboarded: true, agents: [], fast: { enabled: false } }),
  saveSettings: (p: unknown) => p,
}));
vi.mock('../../../src/main/store/secrets', () => ({
  hasSecret: (name: string) => name === 'FIREWORKS_API_KEY' || name === 'OPENROUTER_API_KEY',
  getSecret: () => undefined,
  listSecrets: () => [],
  setSecret: vi.fn(),
  deleteSecret: vi.fn(),
}));
vi.mock('../../../src/main/agents/claude-path', () => ({ findExecutable: () => undefined }));
vi.mock('../../../src/main/computer/platform/darwin', () => ({
  macHelperPermissions: async () => null,
  requestMacHelperPermission: async () => true,
}));

const { registerSettings } = await import('../../../src/main/settings/index');

beforeEach(() => {
  process.env.ALBIREO_SMOKE_DIR = '1';
  fake.handlers.clear();
  registerSettings();
});
afterEach(() => { delete process.env.ALBIREO_SMOKE_DIR; });

it('保存済みの鍵を復号できないときは「鍵が違う」ではなく unreadable を返す', async () => {
  const call = (channel: string, req?: unknown) => fake.handlers.get(channel)!({}, req);
  await expect(call('secrets:test', { name: 'FIREWORKS_API_KEY' })).resolves.toMatchObject({ ok: false, error: 'unreadable' });
  await expect(call('fast:testKey', {})).resolves.toMatchObject({ ok: false, error: 'unreadable' });
  // 保存が無い鍵は今までどおり key（キーが無い）として返す
  await expect(call('secrets:test', { name: 'OPENAI_API_KEY' })).resolves.toMatchObject({ ok: false, error: 'key' });
});
