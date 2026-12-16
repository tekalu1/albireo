// 設定とオンボーディングで共通の部品のうち、設定に書く形（振り分けの段）の読み書き
import { describe, expect, it } from 'vitest';
import { profileOf, pairOf, CONNS, AGENT_NAME, AGENT_CONNS, PROV } from '../../../src/renderer/foundation/setup/parts.js';
import { DEFAULT_AGENT } from '../../../src/shared/agent';

describe('振り分けの候補（エージェント × 接続先）', () => {
  it('どの組も、設定に書いた形から同じ組に読み戻せる', () => {
    for (const a of Object.keys(AGENT_NAME) as (keyof typeof AGENT_CONNS)[]) {
      for (const c of AGENT_CONNS[a]) {
        const p = profileOf(a, c);
        expect(p.secretRef).toBe(PROV[c as keyof typeof PROV].secret);
        expect(pairOf(p)).toEqual({ a, c });
      }
    }
  });

  it('Claude Code × Fireworks は既定のエージェントそのもの', () => {
    expect(profileOf('cc', 'fw')).toBe(DEFAULT_AGENT);
    expect(pairOf(DEFAULT_AGENT)).toEqual({ a: 'cc', c: 'fw' });
  });

  it('組ごとに id が重ならない（段には id で書く）', () => {
    const ids = (Object.keys(AGENT_CONNS) as (keyof typeof AGENT_CONNS)[]).flatMap((a) => AGENT_CONNS[a].map((c) => profileOf(a, c).id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('Codex は OpenAI、OpenCode は OpenRouter の鍵だけで、B の種類（codex・opencode）で書く', () => {
    expect(AGENT_CONNS.cx).toEqual(['oa']);
    expect(AGENT_CONNS.oc).toEqual(['or']);
    expect(profileOf('cx', 'oa')).toMatchObject({ kind: 'codex', secretRef: 'OPENAI_API_KEY' });
    expect(profileOf('oc', 'or')).toMatchObject({ kind: 'opencode', secretRef: 'OPENROUTER_API_KEY' });
    expect(pairOf({ ...profileOf('oc', 'or'), id: 'other' })).toEqual({ a: 'oc', c: 'or' });
    expect(CONNS).toContain('oa');
  });

  it('知らない鍵の組は読み戻さない（画面に出さない）', () => {
    expect(pairOf(undefined)).toBeNull();
    expect(pairOf({ ...DEFAULT_AGENT, id: 'x', secretRef: 'SOMETHING_ELSE' })).toBeNull();
  });
});
