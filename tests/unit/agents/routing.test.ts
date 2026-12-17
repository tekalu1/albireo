import { expect, it, vi } from 'vitest';
import { DEFAULT_AGENT, type AgentProfile } from '@shared/agent';
import { candidates, difficulty, judgeLevel, pcCandidates, updateTiers } from '../../../src/main/agents/routing';
import { DEFAULT_SETTINGS } from '../../../src/main/store/settings';

const scores = { diagnose: 0, choose: 0, long_procedure: 0, many_parts: 0, writes_shared: 0, security_gate: 0 };
const agents = ([1, 2, 2, 3] as const).map((level, i): AgentProfile => ({ ...DEFAULT_AGENT, level, id: 'a' + i }));

it('Pleiad と同じ 6 項目で仕事の重さを決め、境界の 0.3 を拾う', () => {
  expect(difficulty({ ...scores, diagnose: 0.29 })).toBe(1);
  expect(difficulty({ ...scores, choose: 0.3 })).toBe(2);
  expect(difficulty({ ...scores, writes_shared: 0.5 })).toBe(2);
  expect(difficulty({ ...scores, many_parts: 0.6, long_procedure: 1 })).toBe(2);
  expect(difficulty({ ...scores, many_parts: 0.6, long_procedure: 1, diagnose: 0.5 })).toBe(3);
  expect(difficulty({ ...scores, security_gate: 0.5 })).toBe(3);
});

it('分けるときは、段の中は登録した順で、指定の段から上へ、その後に下へ移る', () => {
  expect(candidates(agents, 2, new Map(), { skipAt: 85, split: true }).map(a => a.id)).toEqual(['a1', 'a2', 'a3', 'a0']);
  expect(candidates(agents, 3, new Map(), { skipAt: 85, split: true }).map(a => a.id)).toEqual(['a3', 'a1', 'a2', 'a0']);
});

it('分けないときは、どの段も PC 操作も 1 つの並び（無ければ登録の順）。段ごとの並びは残っていても使わない', () => {
  const tiers = { light: ['a3'], normal: ['a3'], heavy: ['a3'] };
  for (const level of [1, 2, 3] as const) {
    expect(candidates(agents, level, new Map(), { skipAt: 85 }).map(a => a.id)).toEqual(['a0', 'a1', 'a2', 'a3']);
    expect(candidates(agents, level, new Map(), { skipAt: 85, split: false, list: ['a2', 'a0', 'missing', 'a2'], tiers }).map(a => a.id)).toEqual(['a2', 'a0']);
  }
  const status = new Map([['a2', { failed: true }]]);
  expect(pcCandidates(agents, status, { skipAt: 85, list: ['a2', 'a0'], pc: ['a3'] }).map(a => a.id)).toEqual(['a0']);
  expect(pcCandidates(agents, status, { skipAt: 85, split: true, list: ['a2', 'a0'], pc: ['a3'] }).map(a => a.id)).toEqual(['a3']);
});

it('保存で登録が変わったら、1 つの並びから消えた候補を外し、増えた候補を末尾に足す', () => {
  const settings = { ...DEFAULT_SETTINGS, agents, routing: { skipAt: 85, split: false, list: ['a3', 'a1', 'a0', 'a2'] } };
  const next = [agents[1], agents[3], { ...agents[0], id: 'new' }];
  expect(updateTiers(settings, next).list).toEqual(['a3', 'a1', 'new']);
  expect(updateTiers({ ...settings, routing: { skipAt: 85 } }, next).list).toBeUndefined();
});

it('設定の並べ替えを優先し、無効・しきい値以上・接続失敗・重複・削除済みの候補を外す', () => {
  const tiers = { light: ['a3', 'a2'], normal: ['a2', 'a1', 'a0', 'missing'], heavy: ['a3'] };
  const status = new Map([['a1', { usage: 85 }], ['a2', { usage: 84.9 }], ['a3', { failed: true }]]);
  const list = [{ ...agents[0], enabled: false }, ...agents.slice(1)];
  expect(candidates(list, 1, status, { tiers, skipAt: 85, split: true }).map(a => a.id)).toEqual(['a2']);
  expect(candidates(agents, 1, status, { tiers, skipAt: 90, split: true }).map(a => a.id)).toEqual(['a2', 'a1', 'a0']);
});

it('判定の鍵がない、応答が壊れた、通信が切れたときは段 1。判定が成功すればその段', async () => {
  const answers = Object.fromEntries(Object.entries({ ...scores, security_gate: 1 }).map(([k, noul]) => [k, { type: 'noul', noul }]));
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({})).mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(Response.json({ answers }));
  vi.stubGlobal('fetch', fetchMock);
  try {
    const signal = new AbortController().signal;
    expect(await judgeLevel('依頼', undefined, signal)).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
    for (const level of [1, 1, 3]) expect(await judgeLevel('依頼', 'test', signal)).toBe(level);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).state.task).toBe('依頼');
  } finally { vi.unstubAllGlobals(); }
});
