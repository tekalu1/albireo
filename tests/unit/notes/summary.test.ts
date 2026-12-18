// 議事録の要約の頼み方と読み取り（src/main/notes/summary-format.ts・summary.ts）
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../src/main/agents', () => ({ oneShot: vi.fn() }));
import type { Note } from '../../../src/shared/notes';
import { addRow, newNote } from '../../../src/main/notes/record';
import { parseSummary, summaryRequest } from '../../../src/main/notes/summary-format';
import { summarize, SummaryFail } from '../../../src/main/notes/summary';
import { AgentError } from '../../../src/main/agents/turn';

const meeting = (): Note => {
  let note = newNote('n', 'ja', 0, '定例');
  note = addRow(note, { id: 'r7', at: 1000, end: 2000, source: 'system', speaker: 'a', text: '来月リリースします' });
  note = addRow(note, { id: 'r9', at: 3000, end: 3000, source: 'memo', speaker: '', text: 'リリース日' });
  return { ...note, durationMs: 120_000 };
};

describe('要約', () => {
  it('行を短い番号で渡し、話者とメモの印を付ける', () => {
    const { system, text, refs } = summaryRequest(meeting());
    expect(system).toContain('language with code "ja"');
    expect(text).toContain('[r1 00:01] 相手 A: 来月リリースします');
    expect(text).toContain('[r2 00:03] memo: リリース日');
    expect(refs.get('r1')).toBe('r7');
  });

  it('前置きやコード枠があっても JSON を読み、知らない番号の根拠は落とす', () => {
    const refs = new Map([['r1', 'r7']]);
    const raw = '了解です。\n```json\n{"decisions":[{"text":"来月出す","cites":["r1","r99"]}],"todos":[],"topics":[{"text":" 日程 ","cites":[]}]}\n```';
    expect(parseSummary(raw, refs, 5)).toEqual({ v: 1, at: 5, decisions: [{ text: '来月出す', cites: ['r7'] }], todos: [], topics: [{ text: '日程', cites: [] }] });
    expect(parseSummary('{"decisions":"x"}', refs)).toBeNull();
  });

  it('1 分未満・空のノートは呼ばずに断り、接続先が無ければ noAgent', async () => {
    const call = vi.fn();
    await expect(summarize({ ...meeting(), durationMs: 30_000 }, undefined, call)).rejects.toMatchObject({ reason: 'short' });
    await expect(summarize({ ...newNote('n', 'ja', 0), durationMs: 120_000 }, undefined, call)).rejects.toMatchObject({ reason: 'empty' });
    expect(call).not.toHaveBeenCalled();
    await expect(summarize(meeting(), undefined, vi.fn().mockRejectedValue(new AgentError('model')))).rejects.toBeInstanceOf(SummaryFail);
    await expect(summarize(meeting(), undefined, vi.fn().mockRejectedValue(new AgentError('model')))).rejects.toMatchObject({ reason: 'noAgent' });
    await expect(summarize(meeting(), undefined, vi.fn().mockResolvedValue('形が違う'))).rejects.toMatchObject({ reason: 'failed' });
    const ok = await summarize(meeting(), undefined, vi.fn().mockResolvedValue('{"decisions":[],"todos":[{"text":"日程を決める","cites":["r2"]}],"topics":[]}'));
    expect(ok.todos).toEqual([{ text: '日程を決める', cites: ['r9'] }]);
  });
});
