import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'albireo-endpoint-'));
vi.mock('electron', () => ({ app: { getPath: () => home } }));

import { availability, noteFailure } from '../../../src/main/agents/connections';
import { AgentError } from '../../../src/main/agents/turn';
import { testConnection } from '../../../src/main/agents/test-connection';
vi.mock('../../../src/main/agents/claude-path', () => ({ findCli: () => 'installed' }));
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

import { endpointEnv, endpointHome, endpointProfile } from '../../../src/main/agents/endpoint';
import { endpointModel, shapeOf, type AgentProfile } from '../../../src/shared/agent';

const profile = (kind: AgentProfile['kind']): AgentProfile => ({
  id: 'x', kind, label: 'x', model: '', level: 1, enabled: true,
  secretRef: 'FIREWORKS_API_KEY', baseUrl: 'https://api.fireworks.ai/inference/v1',
});

describe('CLI の接続先', () => {
  it('API の形の合うプリセットだけを通し、Fireworks の既定は auto', () => {
    expect(endpointProfile(profile('claude-code'))).toBe(true);
    expect(endpointProfile({ ...profile('devin'), secretRef: undefined, baseUrl: undefined })).toBe(false);
    expect(!!shapeOf({ ...profile('codex'), secretRef: 'OPENAI_API_KEY' })).toBe(true);
    expect(!!shapeOf({ ...profile('codex'), secretRef: 'ANTHROPIC_API_KEY' })).toBe(false);
    expect(endpointModel(profile('claude-code'))).toBe('auto');
  });

  it('同じキーの行だけが上限にかかり、ログインには移れる。キーを替えると解除する', () => {
    vi.stubEnv('FIREWORKS_API_KEY', 'first');
    noteFailure(profile('codex'), new AgentError('limit'));
    for (const kind of ['claude-code', 'openai-compatible', 'opencode'] as const) {
      expect(availability({ ...profile(kind), id: kind }).usage).toBe(100);
    }
    expect(availability({ ...profile('codex'), id: 'login', secretRef: undefined, baseUrl: undefined }).usage).toBe(0);
    vi.stubEnv('FIREWORKS_API_KEY', 'second');
    expect(availability(profile('codex')).usage).toBe(0);
  });

  it('カスタムの Responses API が無ければ CLI を起動せず形の誤りを返す', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('', { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    const p = { ...profile('codex'), secretRef: 'CUSTOM_API_KEY', baseUrl: 'https://example.com/v1' };
    expect(await testConnection(p, 'test-only')).toMatchObject({ ok: false, error: 'shape' });
    expect(fetch.mock.calls[0][0]).toBe('https://example.com/v1/responses');
  });

  it('Claude Code は専用の置き場に閉じ込め、鍵は環境変数だけに置く', () => {
    const p = profile('claude-code');
    const env = endpointEnv(p, 'SECRET_VALUE');
    expect(env.CLAUDE_CONFIG_DIR).toBe(endpointHome(p));
    expect(env.ANTHROPIC_BASE_URL).toBe('https://api.fireworks.ai/inference');
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe('SECRET_VALUE');
    expect(env.ANTHROPIC_MODEL).toBe('auto');
    expect(endpointHome(p)).toContain('cli-endpoints');
  });

  it('OpenCode・Grok・Copilot の設定ファイルに鍵の値を書かない', () => {
    for (const kind of ['opencode', 'grok', 'copilot'] as const) {
      const p = profile(kind);
      const env = endpointEnv(p, 'SECRET_VALUE');
      expect(env.ALBIREO_API_KEY).toBe('SECRET_VALUE');
      const text = kind === 'opencode' ? String(env.OPENCODE_CONFIG_CONTENT) : readFileSync(join(endpointHome(p), kind === 'grok' ? 'config.toml' : 'providers.json'), 'utf8');
      expect(text).not.toContain('SECRET_VALUE');
      expect(text).toContain('ALBIREO_API_KEY');
    }
  });
});
