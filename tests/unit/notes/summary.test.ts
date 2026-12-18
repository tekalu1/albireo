// 議事録の要約の頼み方と読み取り（src/main/notes/summary-format.ts・summary.ts）
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../src/main/agents', () => ({ oneShot: vi.fn() }));
import type { Note } from '../../../src/shared/notes';
import { addRow, newNote } from '../../../src/main/notes/record';
import { concatSummaries, mergeRequest, parseSummary, summaryRequest } from '../../../src/main/notes/summary-format';
import { autoSummaryPlan, summarize, SummaryFail } from '../../../src/main/notes/summary';
import { SUMMARY_CHUNK_CHARS } from '../../../src/main/notes/summary-format';
import { transcriptChars } from '../../../src/shared/notes';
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

  // 長い会議: 1 行およそ 40 字の発言を 300 行（約 12,000 字）
  const long = (): Note => {
    let note = newNote('n', 'ja', 0, '長い会議');
    for (let i = 1; i <= 300; i++) {
      note = addRow(note, { id: 'r' + i, at: i * 10_000, end: i * 10_000 + 5000, source: i % 2 ? 'system' : 'mic', speaker: i % 2 ? 'a' : 'me', text: `議題 ${i} について話しました。これは長い会議の発言です。` });
    }
    return { ...note, durationMs: 3_000_000 };
  };

  it('長い会議は行の切れ目で分け、番号は通しで、どの行もちょうど 1 つの部分に入る', () => {
    const { parts, refs } = summaryRequest(long(), { chunkChars: 3000 });
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThan(3000 + 200);
    const seen = parts.flatMap(p => [...p.matchAll(/\[(r\d+) /g)].map(m => m[1]));
    expect(seen).toEqual([...refs.keys()]);
    expect(parts[0]).toMatch(/^Transcript part 1 of \d+ \(/);
    // 短い会議は分けない
    expect(summaryRequest(meeting()).parts).toHaveLength(1);
  });

  it('部分の数は上限に収め、溢れるときは 1 つの部分を大きくする', () => {
    const { parts } = summaryRequest(long(), { chunkChars: 500, maxParts: 4 });
    expect(parts.length).toBeLessThanOrEqual(4);
    expect(parts.length).toBeGreaterThan(1);
  });

  it('分けたときは部分ごとに要約してから 1 つにまとめ、根拠は行の id に戻す', async () => {
    const note = long();
    const calls: string[] = [];
    const call = vi.fn(async (system: string, text: string) => {
      calls.push(system.startsWith('You merge') ? 'merge' : 'part');
      if (system.startsWith('You merge')) {
        expect(text).toContain('Part 1:');
        return '{"decisions":[{"text":"全体で決めた","cites":["r1","r300"]}],"todos":[],"topics":[]}';
      }
      const first = /\[(r\d+) /.exec(text)![1];
      return `{"decisions":[{"text":"部分の決定","cites":["${first}"]}],"todos":[],"topics":[]}`;
    });
    const summary = await summarize(note, undefined, call, { chunkChars: 3000 });
    const parts = summaryRequest(note, { chunkChars: 3000 }).parts.length;
    expect(calls).toEqual([...Array(parts).fill('part'), 'merge']);
    expect(summary.decisions).toEqual([{ text: '全体で決めた', cites: ['r1', 'r300'] }]);
  });

  it('まとめが失敗しても、部分の要約を並べたもので代える（同じ文は 1 つにする）', async () => {
    const call = vi.fn(async (system: string, text: string) => {
      if (system.startsWith('You merge')) throw new Error('down');
      const first = /\[(r\d+) /.exec(text)![1];
      return `{"decisions":[{"text":"同じ決定","cites":["${first}"]}],"todos":[{"text":"${first} の宿題","cites":["${first}"]}],"topics":[]}`;
    });
    const summary = await summarize(long(), undefined, call, { chunkChars: 3000 });
    expect(summary.decisions).toHaveLength(1);
    expect(summary.decisions[0].cites.length).toBeGreaterThan(1);
    expect(summary.todos.length).toBeGreaterThan(1);
    // 部分の要約が形を外したら失敗
    await expect(summarize(long(), undefined, vi.fn().mockResolvedValue('x'), { chunkChars: 3000 })).rejects.toMatchObject({ reason: 'failed' });
  });

  it('まとめの頼みには、部分の項目を番号のまま渡す', () => {
    const refs = new Map([['r1', 'r7'], ['r2', 'r9']]);
    const partial = { v: 1 as const, at: 0, decisions: [{ text: 'A', cites: ['r9'] }], todos: [], topics: [] };
    const { system, text } = mergeRequest(meeting(), [partial, partial], refs);
    expect(system).toContain('language with code "ja"');
    expect(text).toContain('"cites":["r2"]');
    expect(concatSummaries([partial, partial], 1).decisions).toEqual([{ text: 'A', cites: ['r9'] }]);
  });

  // 文字起こしがちょうど chars 字のノート（1 行 100 字。端数は最後の行で合わせる。マイクの行は PC の音の行の響きとして落ちるので、PC の音の 2 人で作る）
  const sized = (chars: number): Note => {
    let note = newNote('n', 'ja', 0, '長さ');
    for (let i = 0, left = chars; left > 0; i++, left -= 100) {
      note = addRow(note, { id: 'r' + (i + 1), at: i * 5000, end: i * 5000 + 4000, source: 'system', speaker: i % 2 ? 'a' : 'b', text: 'あ'.repeat(Math.min(100, left)) });
    }
    return { ...note, durationMs: 7_200_000 };
  };

  it('6 万字以下は止めたときに自動で要約し、6 万字を超えると自動では呼ばずに見送る', () => {
    const at = sized(SUMMARY_CHUNK_CHARS), over = sized(SUMMARY_CHUNK_CHARS + 1);
    expect(transcriptChars(at)).toBe(SUMMARY_CHUNK_CHARS);
    expect(transcriptChars(over)).toBe(SUMMARY_CHUNK_CHARS + 1);
    expect(autoSummaryPlan(meeting(), true)).toBe('run');
    expect(autoSummaryPlan(at, true)).toBe('run');
    expect(autoSummaryPlan(over, true)).toBe('skipped-long');
    // 設定で切っている・作れない（1 分未満・空）ときは、長くても何もしない
    expect(autoSummaryPlan(over, false)).toBe('none');
    expect(autoSummaryPlan({ ...meeting(), durationMs: 30_000 }, true)).toBe('none');
    expect(autoSummaryPlan(newNote('n', 'ja', 0), true)).toBe('none');
  });

  it('見送った長い文字起こしも、人が「要約を作る」を押せば分けて要約する', async () => {
    const note = sized(SUMMARY_CHUNK_CHARS * 2);
    expect(autoSummaryPlan(note, true)).toBe('skipped-long');
    const calls: string[] = [];
    const call = vi.fn(async (system: string, text: string) => {
      if (system.startsWith('You merge')) { calls.push('merge'); return '{"decisions":[{"text":"全体","cites":["r1"]}],"todos":[],"topics":[]}'; }
      calls.push('part');
      expect(text.length).toBeLessThan(SUMMARY_CHUNK_CHARS * 1.5);
      return '{"decisions":[],"todos":[],"topics":[]}';
    });
    // 既定の分け方（SUMMARY_CHUNK_CHARS）のまま呼ぶ
    const summary = await summarize(note, undefined, call);
    expect(calls.filter(c => c === 'part').length).toBeGreaterThan(1);
    expect(calls[calls.length - 1]).toBe('merge');
    expect(summary.decisions).toEqual([{ text: '全体', cites: ['r1'] }]);
  });
});
