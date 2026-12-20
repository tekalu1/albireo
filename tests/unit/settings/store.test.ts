// 単位 F：設定の保存・鍵の保存・鍵の確かめの分け方の単体試験。
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// safeStorage は偽物（文字を逆に並べて base64）。本物の DPAPI は試験で使わない
vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getGPUInfo: async () => ({}) },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(`enc:${[...s].reverse().join('')}`),
    decryptString: (b: Buffer) => [...b.toString().slice(4)].reverse().join(''),
  },
  shell: {},
  systemPreferences: {},
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: () => {} },
}));

const { DEFAULT_SETTINGS, loadSettings, resetSettingsCache, saveSettings } = await import('../../../src/main/store/settings');
const { deleteSecret, getSecret, hasSecret, listSecrets, markSecretUsed, setSecret } = await import('../../../src/main/store/secrets');
const { classify, testKey } = await import('../../../src/main/settings/keytest');
const { hasUsableAgent } = await import('../../../src/main/settings/index');

it('ライトモードを保存した古い設定ファイルから言語を読み込める', () => {
  const path = join(dir, 'settings.json');
  writeFileSync(path, JSON.stringify({ theme: 'light', lang: 'en' }));
  expect(loadSettings(path).lang).toBe('en');
});

let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'albireo-f-')); resetSettingsCache(); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); resetSettingsCache(); });

describe('設定の保存', () => {
  it('無ければ既定を返し、保存したものを読み直せる', () => {
    const p = join(dir, 'settings.json');
    expect(loadSettings(p).character.name).toBe('Albireo');
    saveSettings({ character: { ...DEFAULT_SETTINGS.character, name: 'ベガ', look: 'amber' }, routing: { skipAt: 90 } }, p);
    resetSettingsCache();
    const s = loadSettings(p);
    expect(s.character.name).toBe('ベガ');
    expect(s.character.look).toBe('amber');
    expect(s.routing.skipAt).toBe(90);
    expect(s.call.speed).toBe('mid'); // 触っていない節は既定のまま
  });
  it('古いファイル（新しい項目が無い）でも既定で埋まる', () => {
    const p = join(dir, 'settings.json');
    saveSettings({ character: { name: 'X' } as never }, p);
    resetSettingsCache();
    const s = loadSettings(p);
    expect(s.character.name).toBe('X');
    expect(s.character.look).toBe('gold');
    expect(s.character.reduceMotion).toBe(false);
    expect(s.routing.skipAt).toBe(85);
  });
  it('動きを減らす設定を保存して読み直せる', () => {
    const p = join(dir, 'settings.json');
    expect(loadSettings(p).character.reduceMotion).toBe(false);
    saveSettings({ character: { ...DEFAULT_SETTINGS.character, reduceMotion: true } }, p);
    resetSettingsCache();
    expect(loadSettings(p).character.reduceMotion).toBe(true);
  });
  it('既定の名前は Albireo（「（仮）」を付けない）', () => {
    expect(DEFAULT_SETTINGS.character.name).toBe('Albireo');
  });
  it('オンボーディングの途中のページを保存して読み直せる', () => {
    const p = join(dir, 'settings.json');
    expect(loadSettings(p).onboarding).toBeUndefined();
    const onboarding = { step: 'char' as const, seen: ['agent' as const, 'char' as const], agents: ['an'], name: 'ベガ', voice: 'calm' as const, look: 'amber' as const };
    saveSettings({ onboarding }, p);
    resetSettingsCache();
    expect(loadSettings(p).onboarding).toEqual(onboarding);
    expect(loadSettings(p).onboarded).toBe(false);
  });
  it('オンボーディングを終えたら途中のページを消す（undefined の項目は保存先から消える）', () => {
    const p = join(dir, 'settings.json');
    saveSettings({ onboarding: { step: 'trust' as const, seen: ['agent', 'char', 'trust'], agents: [] } }, p);
    expect(JSON.parse(readFileSync(p, 'utf8')).onboarding).toBeDefined();
    saveSettings({ onboarded: true, onboarding: undefined }, p);
    resetSettingsCache();
    const s = loadSettings(p);
    expect(s.onboarded).toBe(true);
    expect(s.onboarding).toBeUndefined();
    expect('onboarding' in JSON.parse(readFileSync(p, 'utf8'))).toBe(false);
  });
  it('読めない settings.json は初期値へ戻し、元のファイルを .broken に残す（上書きしない）', () => {
    const p = join(dir, 'settings.json');
    writeFileSync(p, '{broken');
    const s = loadSettings(p);
    expect(s.character.name).toBe('Albireo');
    expect(existsSync(`${p}.broken`)).toBe(true);
    expect(readFileSync(`${p}.broken`, 'utf8')).toBe('{broken');
    saveSettings({ lang: 'en' }, p);
    expect(existsSync(p)).toBe(true);
    expect(readFileSync(`${p}.broken`, 'utf8')).toBe('{broken');
    // もう一度壊れても、前の退避を上書きしない
    resetSettingsCache();
    writeFileSync(p, 'not json');
    loadSettings(p);
    expect(existsSync(`${p}.broken-2`)).toBe(true);
    expect(readFileSync(`${p}.broken`, 'utf8')).toBe('{broken');
  });
  it('形の崩れた項目は既定に戻し、正しい項目は残す（設定画面が例外で止まらない）', () => {
    const p = join(dir, 'settings.json');
    writeFileSync(p, JSON.stringify({
      lang: 'en', sound: false,
      call: { speed: 'fast', stt: 'bogus', micOnAtStart: false },
      character: { name: 'ベガ', look: 'neon', reduceMotion: true, note: 123 },
      routing: { skipAt: 90, list: 'not-a-list', tiers: { light: 'x' } },
      agents: [{ ...DEFAULT_SETTINGS.agents[0], id: 'a', level: 9 }, null, 'x'],
      permissions: { borrowMouse: false },
      place: { display: 'x', corner: 'br', dx: 1, dy: 2 },
    }));
    const s = loadSettings(p);
    expect(s.lang).toBe('en');
    expect(s.sound).toBe(false);
    expect(s.call).toMatchObject({ speed: 'fast', stt: 'auto', micOnAtStart: false });
    expect(s.character).toMatchObject({ name: 'ベガ', look: 'gold', reduceMotion: true, note: '' });
    expect(s.routing.skipAt).toBe(90);
    expect(s.routing.list).toEqual(['a']);
    expect(s.routing.split).toBe(false);
    expect(s.routing.tiers).toBeUndefined();
    expect(s.agents).toHaveLength(1);
    expect(s.agents[0]).toMatchObject({ id: 'a', level: 1 });
    expect(s.permissions.borrowMouse).toBe(false);
    expect(s.place).toBeUndefined();
    // 節そのものが壊れていても配列・オブジェクトとして読み込める
    resetSettingsCache();
    writeFileSync(p, JSON.stringify({ agents: 'oops', routing: null, call: [], character: 'x', permissions: 3 }));
    const t = loadSettings(p);
    expect(Array.isArray(t.agents)).toBe(true);
    expect(t.agents.length).toBeGreaterThan(0);
    expect(Array.isArray(t.routing.list)).toBe(true);
    expect(t.character.name).toBe('Albireo');
  });
});

describe('v0.1 の保存の形を読む', () => {
  const fw = { id: 'fireworks-ultrafast', kind: 'fireworks', label: 'Claude Code · Fireworks Ultra-fast', model: DEFAULT_SETTINGS.agents[0].model,
    baseUrl: 'https://api.fireworks.ai/inference/v1', secretRef: 'FIREWORKS_API_KEY', level: 1, enabled: true };
  const write = (p: string, data: object) => writeFileSync(p, JSON.stringify(data));

  it('Claude Code · Fireworks は Pleiad Agent · Fireworks に読み替え、1 度だけ書き戻す。並びが 1 つなら分けない', () => {
    const p = join(dir, 'settings.json');
    write(p, { agents: [fw], routing: { skipAt: 85 } });
    const s = loadSettings(p);
    expect(s.agents).toEqual([{ ...fw, kind: 'openai-compatible', label: 'Pleiad Agent · Fireworks' }]);
    expect(s.routing).toEqual({ skipAt: 85, split: false, list: ['fireworks-ultrafast'] });
    expect(JSON.parse(readFileSync(p, 'utf8')).agents[0].kind).toBe('openai-compatible');
    resetSettingsCache();
    expect(loadSettings(p)).toEqual(s);
  });

  it('現在の並びは再起動しても同じキーの CLI と Pleiad Agent を別々に残す', () => {
    const p = join(dir, 'settings.json');
    const agents = ['openai-compatible', 'claude-code', 'codex', 'opencode', 'copilot', 'grok'].map(kind =>
      ({ ...fw, id: kind, kind, model: '' }));
    const routing = { skipAt: 85, split: false, list: agents.map(a => a.id) };
    write(p, { agents, routing });
    expect(loadSettings(p)).toMatchObject({ agents, routing });
  });

  it('鍵を持つ Claude Code・Codex・OpenCode は Pleiad Agent にし、同じ組は最初の 1 つにまとめて振り分けの id を付け替える', () => {
    const p = join(dir, 'settings.json');
    const agents = [
      fw,
      { id: 'cc-fw', kind: 'claude-code', label: 'Claude Code · Fireworks', model: fw.model, secretRef: 'FIREWORKS_API_KEY', baseUrl: 'https://api.fireworks.ai/inference', level: 2, enabled: true },
      { id: 'cc-an', kind: 'claude-code', label: 'Claude Code · Anthropic', model: 'claude-x', secretRef: 'ANTHROPIC_API_KEY', baseUrl: 'https://api.anthropic.com', level: 2, enabled: true },
      { id: 'openai-codex', kind: 'codex', label: 'Codex', model: 'gpt-x', secretRef: 'OPENAI_API_KEY', level: 3, enabled: true },
      { id: 'oc-custom', kind: 'opencode', label: 'OpenCode', name: 'My LLM', model: 'm', secretRef: 'MY_API_KEY', baseUrl: 'https://llm.example/v1', level: 3, enabled: true },
      { id: 'login', kind: 'codex', label: 'Codex', model: '', level: 1, enabled: true },
    ];
    const tiers = { light: ['fireworks-ultrafast', 'login'], normal: ['cc-fw', 'cc-an'], heavy: ['openai-codex', 'oc-custom', 'cc-fw'] };
    write(p, { agents, routing: { skipAt: 85, tiers } });
    const s = loadSettings(p);
    expect(s.agents.map(a => [a.id, a.kind, a.label, a.baseUrl])).toEqual([
      ['fireworks-ultrafast', 'openai-compatible', 'Pleiad Agent · Fireworks', 'https://api.fireworks.ai/inference/v1'],
      ['cc-an', 'openai-compatible', 'Pleiad Agent · Anthropic', 'https://api.anthropic.com/v1'],
      ['openai-codex', 'openai-compatible', 'Pleiad Agent · OpenAI', 'https://api.openai.com/v1'],
      ['oc-custom', 'openai-compatible', 'Pleiad Agent · My LLM', 'https://llm.example/v1'],
      ['login', 'codex', 'Codex', undefined],
    ]);
    // cc-fw は fireworks-ultrafast と同じ組（Fireworks の既定のモデル）。並びでは fireworks-ultrafast に付け替える
    expect(s.routing.split).toBe(true);
    expect(s.routing.tiers).toEqual({
      light: ['fireworks-ultrafast', 'login'], normal: ['fireworks-ultrafast', 'cc-an'], heavy: ['openai-codex', 'oc-custom', 'fireworks-ultrafast'],
    });
    expect(s.routing.list).toEqual(['fireworks-ultrafast', 'cc-an', 'openai-codex', 'oc-custom', 'login']);
    expect(s.routing.pc).toEqual(['fireworks-ultrafast', 'cc-an', 'openai-codex', 'oc-custom', 'login']);
  });

  it('段と PC 操作の試す順がどれも同じなら分けない。違えば分ける（段は登録と level から埋める）', () => {
    const a = { ...fw, kind: 'openai-compatible', id: 'a' };
    const b = { ...a, id: 'b', model: 'other' };
    const p = join(dir, 'settings.json');
    write(p, { agents: [a, b], routing: { skipAt: 85 } });
    expect(loadSettings(p).routing).toEqual({ skipAt: 85, split: false, list: ['a', 'b'] });
    resetSettingsCache();
    write(p, { agents: [a, { ...b, level: 2 }], routing: { skipAt: 85 } });
    expect(loadSettings(p).routing).toEqual({
      skipAt: 85, split: true, list: ['b', 'a'], tiers: { light: ['a'], normal: ['b'], heavy: [] }, pc: ['a', 'b'],
    });
    resetSettingsCache();
    write(p, { agents: [a, b], routing: { skipAt: 85, split: false, list: ['b'] } });
    expect(loadSettings(p).routing).toEqual({ skipAt: 85, split: false, list: ['b'] });
  });
});

describe('鍵の保存', () => {
  it('ファイルに平文を書かず、画面には名前だけ（末尾の字も返さない）', () => {
    const p = join(dir, 'secrets.json');
    setSecret('FIREWORKS_API_KEY', '  fw_abcdefgh1234  ', undefined, p);
    const raw = readFileSync(p, 'utf8');
    expect(raw).not.toContain('fw_abcdefgh1234');
    expect(raw).not.toContain('1234');
    expect(listSecrets(p)).toEqual([{ name: 'FIREWORKS_API_KEY', updatedAt: expect.any(Number) }]);
    expect(getSecret('FIREWORKS_API_KEY', p)).toBe('fw_abcdefgh1234'); // 前後の空白は落とす
    expect(hasSecret('FIREWORKS_API_KEY', p)).toBe(true);
    deleteSecret('FIREWORKS_API_KEY', p);
    expect(listSecrets(p)).toEqual([]);
  });
  it('ログイン情報はユーザー名も持ち、パスワードの末尾は作らない・返さない', () => {
    const p = join(dir, 'secrets.json');
    setSecret('login:github.com', 'password-xyz9', 'me', p);
    expect(listSecrets(p)[0]).toEqual({ name: 'login:github.com', user: 'me', updatedAt: expect.any(Number) });
    expect(readFileSync(p, 'utf8')).not.toContain('xyz9');
  });
  it('前の版が保存した hint（キーもログインも）は読むときに捨て、次に書くとファイルから消える', () => {
    const p = join(dir, 'secrets.json');
    writeFileSync(p, JSON.stringify({
      'login:old.example.com': { enc: 'x', hint: 'abcd', updatedAt: 1, user: 'me' },
      FIREWORKS_API_KEY: { enc: 'y', hint: 'wxyz', updatedAt: 2 },
    }));
    expect(listSecrets(p).map((x) => 'hint' in x)).toEqual([false, false]);
    markSecretUsed('login:old.example.com', p);
    const raw = readFileSync(p, 'utf8');
    expect(raw).not.toContain('abcd');
    expect(raw).not.toContain('wxyz');
    expect(raw).not.toContain('hint');
    expect(listSecrets(p)[0].usedAt).toBeGreaterThan(0);
  });
  it('ログインの［編集］は、パスワードが空ならユーザー名だけ替える（鍵は空を断る）', () => {
    const p = join(dir, 'secrets.json');
    setSecret('login:github.com', 'password-xyz9', 'me', p);
    setSecret('login:github.com', '', 'you', p);
    expect(listSecrets(p)[0]).toMatchObject({ user: 'you' });
    expect(getSecret('login:github.com', p)).toBe('password-xyz9');
    expect(() => setSecret('SOME_KEY', '', undefined, p)).toThrow();
  });
  it('空の値は保存しない', () => {
    const p = join(dir, 'secrets.json');
    expect(() => setSecret('X', '   ', undefined, p)).toThrow();
  });
});

describe('鍵を確かめた結果の分け方', () => {
  it('401 はキー、403 は拒否された段、モデルの段の 404 はモデル、ほかはつながらない', () => {
    expect(classify(200, 'key')).toBeNull();
    expect(classify(401, 'key')).toBe('key');
    expect(classify(403, 'key')).toBe('key');
    expect(classify(403, 'model')).toBe('model');
    expect(classify(404, 'model')).toBe('model');
    expect(classify(404, 'key')).toBe('net');
    expect(classify(503, 'model')).toBe('net');
  });
  const refused = () => Response.json({ error: { code: 'FORBIDDEN', param: 'model', message: 'Model is not included.' } }, { status: 403 });
  it.each([200, 403])('既定モデルが断られたとき次の候補が %i ならその結果を返す', async status => {
    const request = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(refused()).mockResolvedValueOnce(status === 200 ? Response.json({}) : refused());
    try {
      const outcome = await testKey('FIREWORKS_API_KEY', 'test-only', DEFAULT_SETTINGS.agents[0].model);
      const model = 'accounts/fireworks/routers/nexus';
      expect(JSON.parse(String(request.mock.calls[2][1]?.body)).model).toBe(model);
      expect(outcome).toMatchObject(status === 200 ? { ok: true, model } : { ok: false, error: 'model' });
    } finally { request.mockRestore(); }
  });
  it('モデルを指さない 403 は候補を替えず、アカウントの停止（plan）として返す', async () => {
    const request = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(new Response('Forbidden', { status: 403 }));
    try {
      const outcome = await testKey('FIREWORKS_API_KEY', 'test-only', DEFAULT_SETTINGS.agents[0].model);
      expect(request).toHaveBeenCalledTimes(2);
      expect(outcome).toMatchObject({ ok: false, issue: 'plan' });
    } finally { request.mockRestore(); }
  });
});

describe('2 回目の起動でエージェントの手順を出すか（O-22）', () => {
  const fw = DEFAULT_SETTINGS.agents[0];
  it('鍵のあるエージェントが 1 つでもあれば出さない', () => {
    expect(hasUsableAgent([fw], () => true)).toBe(true);
    expect(hasUsableAgent([fw], () => false)).toBe(false);
    expect(hasUsableAgent([{ ...fw, enabled: false }], () => true)).toBe(false);
    expect(hasUsableAgent([{ ...fw, secretRef: undefined }], () => false)).toBe(true);
  });
});
