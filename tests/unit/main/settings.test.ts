import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, mergeSettings } from '../../../src/main/store/settings';
import { clearTools, getTool, listTools, registerTool } from '../../../src/main/tools/registry';

describe('設定の重ね方', () => {
  it('節の中は重ね、配列は置き換える', () => {
    const s = mergeSettings(DEFAULT_SETTINGS, { call: { micOnAtStart: false } as any, agents: [] });
    expect(s.call.micOnAtStart).toBe(false);
    expect(s.call.stt).toBe('auto');
    expect(s.agents).toEqual([]);
    expect(DEFAULT_SETTINGS.agents.length).toBe(1); // 既定を壊さない
  });
  it('既定のエージェントは Pleiad Agent · Fireworks の Ultra-fast', () => {
    expect(DEFAULT_SETTINGS.agents[0].kind).toBe('openai-compatible');
    expect(DEFAULT_SETTINGS.agents[0].label).toBe('Pleiad Agent · Fireworks');
    expect(DEFAULT_SETTINGS.agents[0].model).toMatch(/ultrafast/);
  });
});

describe('道具の登録所', () => {
  it('名前は snake_case で、重ねて登録できない', () => {
    clearTools();
    const def = { name: 'content_open', description: '', inputSchema: {}, run: async () => 'ok' };
    registerTool(def);
    expect(getTool('content_open')).toBe(def);
    expect(() => registerTool(def)).toThrow();
    expect(() => registerTool({ ...def, name: 'Bad-Name' })).toThrow();
    expect(listTools().length).toBe(1);
  });
});
