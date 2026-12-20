// 仕事ごとに分けるとき（routing.split）の PC 操作の段と、画面を見るかの判定。
import { expect, it, vi } from 'vitest';
import { DEFAULT_AGENT, type AgentProfile } from '@shared/agent';
import { judgeTask, splitOrder } from '../../../src/main/agents/routing';

const agents = ([1, 2, 3, 3] as const).map((level, i): AgentProfile => ({ ...DEFAULT_AGENT, level, id: 'a' + i }));
const ids = (list: AgentProfile[]) => list.map(a => a.id);
const tiers = { light: ['a0'], normal: ['a1'], heavy: ['a2'] };
const light = agents.filter(a => a.id === 'a0');
const routing = { skipAt: 85, split: true, tiers, pc: ['a3', 'a1'] };

it('分けるとき、PC 操作の依頼は PC 操作の段（routing.pc）の並びを使う', () => {
  expect(ids(splitOrder(agents, new Map(), routing, light, { level: 1, computer: true, screen: false }))).toEqual(['a3', 'a1']);
});

it('PC 操作でない依頼は、今までどおり難しさの段', () => {
  expect(ids(splitOrder(agents, new Map(), routing, light, { level: 1, computer: false, screen: false }))).toEqual(['a0']);
  expect(ids(splitOrder(agents, new Map(), routing, light, { level: 3, computer: false, screen: false }))).toEqual(['a2', 'a1', 'a0']);
});

it('PC 操作の段に使える候補が無ければ、PC 操作の依頼でも難しさの段へ', () => {
  const status = new Map([['a3', { failed: true }], ['a1', { failed: true }]]);
  expect(ids(splitOrder(agents, status, routing, light, { level: 1, computer: true, screen: false }))).toEqual(['a0']);
});

it('画面の項目は 0.4 以上で「要る」。答えが無い・壊れていれば「要らない」', async () => {
  const six = Object.fromEntries(['diagnose', 'choose', 'long_procedure', 'many_parts', 'writes_shared', 'security_gate']
    .map(k => [k, { type: 'noul', noul: k === 'security_gate' ? 1 : 0 }]));
  const answered = (screen?: unknown, computer: unknown = { type: 'noul', noul: 0.9 }) => ({
    answers: { ...six, computer, ...(screen === undefined ? {} : { screen }) },
  });
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json(answered()))
    .mockResolvedValueOnce(Response.json(answered({ type: 'x' })))
    .mockResolvedValueOnce(Response.json(answered({ type: 'noul', noul: 0.39 })))
    .mockResolvedValueOnce(Response.json(answered({ type: 'noul', noul: 0.4 })))
    .mockResolvedValueOnce(Response.json(answered({ type: 'noul', noul: 1.1 }, { type: 'x' })))
    .mockRejectedValueOnce(new Error('network'));
  vi.stubGlobal('fetch', fetchMock);
  try {
    const signal = new AbortController().signal;
    expect(await judgeTask('依頼', 'test', signal)).toEqual({ level: 3, computer: true, screen: false });
    expect(await judgeTask('依頼', 'test', signal)).toEqual({ level: 3, computer: true, screen: false });
    expect(await judgeTask('依頼', 'test', signal)).toEqual({ level: 3, computer: true, screen: false });
    expect(await judgeTask('依頼', 'test', signal)).toEqual({ level: 3, computer: true, screen: true });
    expect(await judgeTask('依頼', 'test', signal)).toEqual({ level: 3, computer: false, screen: false });
    expect(await judgeTask('依頼', 'test', signal)).toEqual({ level: 1, computer: false, screen: false });
    expect(await judgeTask('依頼', 'test', signal, 'none')).toEqual({ level: 1, computer: false, screen: false });
    expect(await judgeTask('依頼', async () => ({ ok: false, reason: 'timeout' }), signal)).toEqual({ level: 1, computer: false, screen: false });
    expect(await judgeTask('依頼', undefined, signal)).toEqual({ level: 1, computer: false, screen: false });
  } finally { vi.unstubAllGlobals(); }
});

it('難しさ・PC 操作・画面の項目を同じ 1 回に入れ、直前の 1 往復を state に添える', async () => {
  const six = Object.fromEntries(['diagnose', 'choose', 'long_procedure', 'many_parts', 'writes_shared', 'security_gate']
    .map(k => [k, { type: 'noul', noul: 0 }]));
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({
    answers: { ...six, computer: { type: 'noul', noul: 0 }, screen: { type: 'noul', noul: 0.8 } },
  }));
  vi.stubGlobal('fetch', fetchMock);
  try {
    const signal = new AbortController().signal;
    const previous = { user: 'この前の頼み', assistant: '前の返事' };
    expect(await judgeTask('これは？', 'test', signal, undefined, previous)).toEqual({ level: 1, computer: false, screen: true });
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload.state.previous).toEqual(previous);
    expect(Object.keys(payload.questions)).toEqual(expect.arrayContaining([
      'diagnose', 'choose', 'long_procedure', 'many_parts', 'writes_shared', 'security_gate', 'computer', 'screen',
    ]));
    expect(payload.questions.screen.instructions).toContain('latest utterance');
    expect(payload.questions.screen.instructions).toContain('prior dialogue only to resolve references');
  } finally { vi.unstubAllGlobals(); }
});
