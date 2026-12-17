// 設定とオンボーディングで共通の部品のうち、設定に書く形（振り分けの段）の読み書き
import { describe, expect, it } from 'vitest';
import { profileOf, pairOf, CONNS, AGENT_NAME, AGENT_CONNS, PROV, CUSTOM } from '../../../src/renderer/foundation/setup/parts.js';
import { DEFAULT_AGENT } from '../../../src/shared/agent';

describe('振り分けの候補（エージェント × 接続先）', () => {
  it('どの組も、設定に書いた形から同じ組に読み戻せる', () => {
    for (const a of Object.keys(AGENT_NAME) as (keyof typeof AGENT_CONNS)[]) {
      for (const c of AGENT_CONNS[a]) {
        if (c === CUSTOM) continue;
        const p = profileOf(a, c) as any;
        expect(p).not.toBeNull();
        expect(pairOf(p)).toEqual({ a, c });
        if (PROV[c as keyof typeof PROV].kind === 'key') expect(p.secretRef).toBe((PROV[c as keyof typeof PROV] as any).secret);
      }
    }
  });

  it('Claude Code × Fireworks は既定のエージェントそのもの', () => {
    expect(profileOf('cc', 'fw')).toBe(DEFAULT_AGENT);
    expect(pairOf(DEFAULT_AGENT)).toEqual({ a: 'cc', c: 'fw' });
  });

  it('組ごとに id が重ならない（段には id で書く）', () => {
    const ids = (Object.keys(AGENT_CONNS) as (keyof typeof AGENT_CONNS)[]).flatMap((a) => AGENT_CONNS[a].filter((c) => c !== CUSTOM).map((c) => (profileOf(a, c) as any).id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('Codex は OpenAI、OpenCode は OpenRouter の鍵のほか、カスタムの接続先も選べる', () => {
    expect(AGENT_CONNS.cx).toEqual(['oa', 'cu']);
    expect(AGENT_CONNS.oc).toEqual(['or', 'cu']);
    expect(profileOf('cx', 'oa')).toMatchObject({ kind: 'codex', secretRef: 'OPENAI_API_KEY' });
    expect(profileOf('oc', 'or')).toMatchObject({ kind: 'opencode', secretRef: 'OPENROUTER_API_KEY' });
    expect(pairOf({ ...profileOf('oc', 'or'), id: 'other' })).toEqual({ a: 'oc', c: 'or' });
    expect(CONNS).toContain('oa');
  });

  it('カスタムの接続先は名前・URL・モデル・鍵の名前を持ち、鍵の名前で読み戻せる', () => {
    const custom = { id: 'custom-codex-1', name: '社内の API', url: 'https://llm.example.com/v1', model: 'qwen3-coder-480b', secretRef: 'CUSTOM_AB12_API_KEY' };
    const p = profileOf('cx', CUSTOM, custom);
    expect(p).toMatchObject({ kind: 'codex', label: 'Codex · 社内の API', baseUrl: custom.url, model: custom.model, secretRef: custom.secretRef, name: custom.name });
    expect(pairOf(p)).toEqual({ a: 'cx', c: 'CUSTOM_AB12_API_KEY' });
    expect(pairOf({ ...p, kind: 'claude-code' })).toEqual({ a: 'cc', c: 'CUSTOM_AB12_API_KEY' });
  });

  it('ログインだけの接続先（Claude・Antigravity・Devin・Grok）は鍵を持たない組として読み戻せる', () => {
    const cc = profileOf('cc', 'login') as any;
    expect(cc).toMatchObject({ kind: 'claude-code', label: 'Claude Code' });
    expect(cc.secretRef).toBeUndefined();
    expect(pairOf(cc)).toEqual({ a: 'cc', c: 'login' });
    for (const [a, kind] of [['ag', 'antigravity'], ['dv', 'devin'], ['gk', 'grok']] as const) {
      const p = profileOf(a, a);
      expect(p).toMatchObject({ kind, label: AGENT_NAME[a] });
      expect(pairOf(p)).toEqual({ a, c: a });
    }
  });

  it('知らない鍵の組は読み戻さない（画面に出さない）', () => {
    expect(pairOf(undefined)).toBeNull();
    expect(pairOf({ ...DEFAULT_AGENT, id: 'x', secretRef: 'SOMETHING_ELSE' })).toBeNull();
  });
});
