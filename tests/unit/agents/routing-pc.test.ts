// 仕事ごとに分けるとき（routing.split）の PC 操作の段。分けないときの動きは変わらない（routing.test.ts）。
import { expect, it, vi } from 'vitest';
import { DEFAULT_AGENT, type AgentProfile } from '@shared/agent';
import { judgeTask, splitOrder } from '../../../src/main/agents/routing';

const agents = ([1, 2, 3, 3] as const).map((level, i): AgentProfile => ({ ...DEFAULT_AGENT, level, id: 'a' + i }));
const ids = (list: AgentProfile[]) => list.map(a => a.id);
const tiers = { light: ['a0'], normal: ['a1'], heavy: ['a2'] };
const light = agents.filter(a => a.id === 'a0');
const routing = { skipAt: 85, split: true, tiers, pc: ['a3', 'a1'] };

it('分けるとき、PC 操作の依頼は PC 操作の段（routing.pc）の並びを使う', async () => {
  const judge = vi.fn().mockResolvedValue({ level: 1, computer: true });
  expect(ids(await splitOrder(agents, new Map(), routing, light, judge))).toEqual(['a3', 'a1']);
  expect(judge).toHaveBeenCalledOnce();
});

it('PC 操作でない依頼は、今までどおり難しさの段', async () => {
  expect(ids(await splitOrder(agents, new Map(), routing, light, async () => ({ level: 1, computer: false })))).toEqual(['a0']);
  expect(ids(await splitOrder(agents, new Map(), routing, light, async () => ({ level: 3, computer: false })))).toEqual(['a2', 'a1', 'a0']);
});

it('PC 操作の段に使える候補が無ければ、PC 操作の依頼でも難しさの段へ', async () => {
  const status = new Map([['a3', { failed: true }], ['a1', { failed: true }]]);
  expect(ids(await splitOrder(agents, status, routing, light, async () => ({ level: 1, computer: true })))).toEqual(['a0']);
});

it('段も PC 操作の段も軽い段と同じ並びなら、判定のために本文を送らない', async () => {
  const same = { skipAt: 85, split: true, tiers: { light: ['a0'], normal: ['a0'], heavy: ['a0'] }, pc: ['a0'] };
  const judge = vi.fn();
  expect(ids(await splitOrder(agents, new Map(), same, light, judge))).toEqual(['a0']);
  expect(judge).not.toHaveBeenCalled();
});

it('PC 操作の項目の答えが無い・壊れていても、段の判定はそのまま（PC 操作ではない扱い）', async () => {
  const six = Object.fromEntries(['diagnose', 'choose', 'long_procedure', 'many_parts', 'writes_shared', 'security_gate']
    .map(k => [k, { type: 'noul', noul: k === 'security_gate' ? 1 : 0 }]));
  const answered = { ...six, computer: { type: 'noul', noul: 0.9 } };
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({ answers: six }))
    .mockResolvedValueOnce(Response.json({ answers: { ...six, computer: { type: 'x' } } }))
    .mockResolvedValueOnce(Response.json({ answers: answered }));
  vi.stubGlobal('fetch', fetchMock);
  try {
    const signal = new AbortController().signal;
    expect(await judgeTask('依頼', 'test', signal)).toEqual({ level: 3, computer: false });
    expect(await judgeTask('依頼', 'test', signal)).toEqual({ level: 3, computer: false });
    expect(await judgeTask('依頼', 'test', signal)).toEqual({ level: 3, computer: true });
    expect(Object.keys(JSON.parse(fetchMock.mock.calls[0][1].body).questions)).toContain('computer');
    expect(await judgeTask('依頼', undefined, signal)).toEqual({ level: 1, computer: false });
  } finally { vi.unstubAllGlobals(); }
});
