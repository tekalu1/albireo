// 設定とオンボーディングで共通の部品のうち、設定に書く形（並びの 1 行 = エージェント・接続先・モデルの組）の読み書き
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_AGENT, NEXUS_MODEL } from '../../../src/shared/agent';

const WORDS: Record<string, string> = { 'pt.ep.with': '{agent} · {conn}', 'pt.conn.custom': 'カスタム' };
let parts: typeof import('../../../src/renderer/foundation/setup/parts.js');
beforeAll(async () => {
  // 部品は言葉を window.Albireo.i18n から引く（呼んだときだけ）
  (globalThis as any).window = { Albireo: { i18n: { t: (k: string) => WORDS[k] ?? k } } };
  parts = await import('../../../src/renderer/foundation/setup/parts.js');
});

describe('並びの 1 行（エージェント・接続先・モデル）', () => {
  it('Pleiad Agent · Fireworks の既定のモデルは、既定のエージェントそのもの', () => {
    const { profileOf, entryOf, idOf } = parts;
    expect(profileOf({ a: 'pa', c: 'fw', m: '' })).toEqual(DEFAULT_AGENT);
    expect(idOf({ a: 'pa', c: 'fw', m: '' })).toBe(DEFAULT_AGENT.id);
    expect(entryOf(DEFAULT_AGENT)).toEqual({ id: DEFAULT_AGENT.id, a: 'pa', c: 'fw', m: '' });
    // 既定のモデルを名前で選んでも、既定と同じ（画面は「既定のモデル」）
    for (const model of [DEFAULT_AGENT.model, NEXUS_MODEL]) {
      const row = entryOf({ ...DEFAULT_AGENT, model })!;
      expect(row.m).toBe('');
      expect(parts.modelText({ a: 'pa', c: 'fw', m: model })).toBeNull();
      expect(profileOf(row)).toEqual(DEFAULT_AGENT);
    }
  });

  it.each([
    [DEFAULT_AGENT.model, 'deepseek-v4p1-flash-1214-ultrafast'],
    [NEXUS_MODEL, 'nexus'],
  ])('Claude Code · Fireworks で選んだ %s は短い名前で表示し、元の名前で保存する', (model, label) => {
    const { profileOf, entryOf, modelText } = parts;
    const row = entryOf(profileOf({ a: 'cc', c: 'fw', m: model }))!;
    expect(modelText(row)).toBe(label);
    expect(profileOf(row).model).toBe(model);
  });

  it('どの組も、設定に書いた形から同じ組に読み戻せる（CLI はログインで、キーを持たない）', () => {
    const { profileOf, entryOf, AGENT_IDS, CONNS, PROV } = parts;
    for (const a of AGENT_IDS) {
      const conns = a === 'pa' ? CONNS : [undefined, ...((parts.AGENT_CONNS as any)[a] ?? [])];
      for (const c of conns) {
        for (const m of ['', 'some-model']) {
          const e = c ? { a, c, m } : { a, m };
          const p = profileOf(e) as any;
          const back = entryOf(p)!;
          expect({ a: back.a, c: back.c, m: back.m }).toEqual({ a, c, m });
          if (c) expect(p).toMatchObject({ secretRef: (PROV as any)[c].secret, baseUrl: (PROV as any)[c].base });
          else expect(p.secretRef).toBeUndefined();
        }
      }
    }
  });

  it('同じエージェントでもモデルが違えば別の行（id が重ならない）', () => {
    const { idOf, sameEntry } = parts;
    const rows = [
      { a: 'cc', m: '' }, { a: 'cc', m: 'claude-opus-5-5' }, { a: 'cx', m: '' },
      { a: 'pa', c: 'fw', m: '' }, { a: 'pa', c: 'fw', m: 'accounts/fireworks/models/kimi-k3' }, { a: 'pa', c: 'or', m: '' },
    ];
    const ids = rows.map(idOf);
    expect(new Set(ids).size).toBe(ids.length);
    expect(sameEntry({ a: 'cc', m: 'x' }, { a: 'cc', c: 'fw', m: 'x' })).toBe(false);   // CLI も接続先で別の行
    expect(sameEntry({ a: 'pa', c: 'fw', m: '' }, { a: 'pa', c: 'or', m: '' })).toBe(false);
  });

  it('Pleiad Agent の名前は「Pleiad Agent · 接続先」、Anthropic も OpenAI 互換の口（/v1）', () => {
    const { profileOf, entryName } = parts;
    expect(entryName({ a: 'pa', c: 'or', m: '' })).toBe('Pleiad Agent · OpenRouter');
    expect(entryName({ a: 'cx', m: '' })).toBe('Codex');
    expect(profileOf({ a: 'pa', c: 'an', m: '' })).toMatchObject({ baseUrl: 'https://api.anthropic.com/v1', secretRef: 'ANTHROPIC_API_KEY', label: 'Pleiad Agent · Anthropic' });
  });

  it('カスタムの接続先は名前・URL・鍵の名前を持ち、鍵の名前で読み戻せる', () => {
    const { profileOf, entryOf } = parts;
    const ref = 'CUSTOM_AB12_API_KEY', custom = { [ref]: { name: '社内の API', url: 'https://llm.example.com/v1' } };
    const p = profileOf({ a: 'pa', c: ref, m: 'qwen3-coder-480b' }, custom) as any;
    expect(p).toMatchObject({ kind: 'openai-compatible', label: 'Pleiad Agent · 社内の API', name: '社内の API', baseUrl: custom[ref].url, model: 'qwen3-coder-480b', secretRef: ref });
    expect(entryOf(p)).toMatchObject({ a: 'pa', c: ref, m: 'qwen3-coder-480b' });
  });

  it('知らない組は読み戻さない（画面に出さない）', () => {
    const { entryOf } = parts;
    expect(entryOf(undefined)).toBeNull();
    expect(entryOf({ ...DEFAULT_AGENT, id: 'x', secretRef: 'SOMETHING_ELSE', baseUrl: undefined } as any)).toBeNull();
    expect(entryOf({ ...DEFAULT_AGENT, kind: 'fireworks' } as any)).toBeNull();
  });

  it('モデルの名前は、Fireworks の長い名前を短くして出す', () => {
    const { modelText } = parts;
    expect(modelText({ a: 'pa', c: 'fw', m: 'accounts/fireworks/models/kimi-k3' })).toBe('kimi-k3');
    expect(modelText({ a: 'cc', m: '' })).toBeNull();
    expect(modelText({ a: 'cc', m: 'claude-opus-5-5' })).toBe('claude-opus-5-5');
  });
});
