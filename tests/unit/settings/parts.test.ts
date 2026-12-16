// 設定とオンボーディングで共通の部品のうち、設定に書く形（振り分けの段）の読み書き
import { describe, expect, it } from 'vitest';
import { profileOf, pairOf, CONNS, AGENT_NAME, PROV } from '../../../src/renderer/foundation/setup/parts.js';
import { DEFAULT_AGENT } from '../../../src/shared/agent';

describe('振り分けの候補（エージェント × 接続先）', () => {
  it('どの組も、設定に書いた形から同じ組に読み戻せる', () => {
    for (const c of CONNS) {
      for (const a of Object.keys(AGENT_NAME)) {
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
    const ids = CONNS.flatMap((c) => Object.keys(AGENT_NAME).map((a) => profileOf(a, c).id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('知らない鍵の組は読み戻さない（画面に出さない）', () => {
    expect(pairOf(undefined)).toBeNull();
    expect(pairOf({ ...DEFAULT_AGENT, id: 'x', secretRef: 'SOMETHING_ELSE' })).toBeNull();
  });
});
