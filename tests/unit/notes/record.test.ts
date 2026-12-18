// 議事録の記録の純粋な部品（src/main/notes/record.ts）。エコーの重複除去・話者の操作・Markdown・検索
import { describe, expect, it } from 'vitest';
import type { Note, NoteRow } from '../../../src/shared/notes';
import { addRow, applySpeakerOp, briefOf, clock, matches, newNote, nextRowId, similarity, speakerName, speakerOpOf, toMarkdown } from '../../../src/main/notes/record';

const row = (id: string, source: NoteRow['source'], at: number, text: string, speaker = source === 'mic' ? 'me' : 'a'): NoteRow =>
  ({ id, source, at, end: at + 2000, speaker, text });
const base = (): Note => newNote('n1', 'ja', new Date(2026, 11, 18, 10, 30).getTime());

describe('議事録の記録', () => {
  it('既定の題は「議事録 月/日 時:分」で、自分の話者がある', () => {
    const note = base();
    expect(note.title).toBe('議事録 12/18 10:30');
    expect(note.me).toBe('me');
    expect(note.speakers.me).toEqual({ label: '', source: 'mic' });
  });

  it('似ている度合いは 2 文字ずつの重なりで測り、記号と空白は見ない', () => {
    expect(similarity('明日の会議は十時から', '明日の会議は、十時から。')).toBe(1);
    expect(similarity('明日の会議', '昨日の資料')).toBeLessThan(0.6);
  });

  it('マイクが PC の音を拾い直した行は落とす（どちらが先に届いても）', () => {
    let note = addRow(base(), row('r1', 'system', 1000, '来週の締め切りを確認します'));
    note = addRow(note, row('r2', 'mic', 1200, '来週の締め切りを確認します'));
    expect(note.rows.map(r => r.id)).toEqual(['r1']);
    let later = addRow(base(), row('r1', 'mic', 1000, '予算は百万円です'));
    later = addRow(later, row('r2', 'system', 900, '予算は百万円です'));
    expect(later.rows.map(r => r.id)).toEqual(['r2']);
  });

  it('時刻が離れていれば、同じ文でも落とさない', () => {
    let note = addRow(base(), row('r1', 'system', 1000, 'よろしくお願いします'));
    note = addRow(note, row('r2', 'mic', 60_000, 'よろしくお願いします'));
    expect(note.rows).toHaveLength(2);
  });

  it('行は時刻の順に並び、新しい相手の話者には札が付き、次の id は最大の次', () => {
    let note = addRow(base(), row('r2', 'mic', 5000, 'b'));
    note = addRow(note, row('r1', 'system', 1000, 'a'));
    expect(note.rows.map(r => r.id)).toEqual(['r1', 'r2']);
    expect(note.speakers.a).toEqual({ label: 'A', source: 'system' });
    expect(nextRowId(note)).toBe('r3');
  });

  it('名前を付けた話者・まとめた行は手で直した印が付き、自分を入れ替えられる', () => {
    let note = addRow(addRow(addRow(base(), row('r1', 'system', 0, 'x', 'a')), row('r2', 'system', 5000, 'y', 'b')), row('r3', 'mic', 9000, 'z'));
    note = applySpeakerOp(note, { op: 'rename', key: 'a', name: '田中' });
    expect(note.speakers.a).toMatchObject({ name: '田中', manual: true });
    expect(speakerName(note, 'a')).toBe('田中');
    note = applySpeakerOp(note, { op: 'merge', key: 'b', into: 'a' });
    expect(note.speakers.b).toBeUndefined();
    expect(note.rows.find(r => r.id === 'r2')).toMatchObject({ speaker: 'a', fixed: true });
    note = applySpeakerOp(note, { op: 'me', key: 'a' });
    expect(note.me).toBe('a');
    expect(note.speakers.me.label).not.toBe('');
    // 前の自分はマイクの話者なので、マイクの中で空いた札の「現地 A」になる
    expect(speakerName(note, 'me')).toBe('現地 A');
    // 名前を付けた時点の行は、手で確かめた行になる（自動の話者分けで動かさない）
    expect(note.rows.find(r => r.id === 'r1')!.fixed).toBe(true);
  });

  it('Markdown は題・要約（根拠の時刻）・文字起こしの順', () => {
    let note = addRow(base(), row('r1', 'mic', 65_000, '来週までに見積もりを出します'));
    note = addRow(note, { id: 'r2', source: 'memo', at: 70_000, end: 70_000, speaker: '', text: '見積もり大事' });
    note = { ...note, durationMs: 90_000, summary: { v: 1, at: 0, decisions: [], todos: [{ text: '見積もりを出す', cites: ['r1', 'zz'] }], topics: [] } };
    const md = toMarkdown(note);
    expect(md).toContain('# 議事録 12/18 10:30');
    expect(md).toContain('### やること\n\n- 見積もりを出す (01:05)');
    expect(md).not.toContain('### 決まったこと');
    expect(md).toContain('**[01:05] 自分**: 来週までに見積もりを出します');
    expect(md).toContain('**[01:10] メモ**: 見積もり大事');
  });

  it('検索は題・本文・話者の名前に当たり、一覧の行に冒頭の文が入る', () => {
    const note = applySpeakerOp(addRow(base(), row('r1', 'system', 0, '契約の更新について')), { op: 'rename', key: 'a', name: '佐藤' });
    expect(matches(note, '契約')).toBe(true);
    expect(matches(note, '佐藤')).toBe(true);
    expect(matches(note, '請求書')).toBe(false);
    expect(briefOf(note, true)).toMatchObject({ id: 'n1', recording: true, hasSummary: false, preview: '契約の更新について' });
    expect(clock(3_725_000)).toBe('1:02:05');
  });
});

describe('話者をまとめる（自分・現地 A・現地 B・相手 A・相手 B のどの組み合わせでも）', () => {
  const KEYS = ['me', 'la', 'lb', 'a', 'b'] as const;
  const five = (): Note => {
    let note = base();
    KEYS.forEach((key, i) => { note = addRow(note, row(`r${i + 1}`, key === 'a' || key === 'b' ? 'system' : 'mic', i * 10_000, `${key} の発言`, key)); });
    return note;
  };
  it('5 人の話者がそろい、出し方は 自分・現地 A・現地 B・相手 A・相手 B', () => {
    const note = five();
    expect(KEYS.map(k => speakerName(note, k))).toEqual(['自分', '現地 A', '現地 B', '相手 A', '相手 B']);
  });
  for (const key of KEYS) {
    for (const into of KEYS) {
      if (key === into) continue;
      it(`${key} を ${into} へまとめる`, () => {
        const note = applySpeakerOp(five(), { op: 'merge', key, into });
        expect(note.speakers[key]).toBeUndefined();
        expect(note.speakers[into]).toMatchObject({ manual: true });
        expect(note.rows.filter(r => r.speaker === into)).toHaveLength(2);
        expect(note.rows.every(r => r.speaker !== key)).toBe(true);
        // 自分をまとめたら、まとめた先が自分になる
        expect(note.me).toBe(key === 'me' ? into : 'me');
        // ほかの話者はそのまま残る
        for (const other of KEYS) if (other !== key) expect(note.speakers[other]).toBeDefined();
      });
    }
  }
  it('行だけに残り話者の表に無いキーへもまとめられる（表に戻す）', () => {
    const note = five();
    const { lb: _gone, ...speakers } = note.speakers;
    const merged = applySpeakerOp({ ...note, speakers }, { op: 'merge', key: 'la', into: 'lb' });
    expect(merged.speakers.lb).toMatchObject({ label: 'B', source: 'mic', manual: true });
    expect(merged.rows.filter(r => r.speaker === 'lb')).toHaveLength(2);
  });
  it('窓から届いた操作を確かめる（形の違うものは通さない）', () => {
    expect(speakerOpOf({ op: 'merge', key: 'la', into: 'lb' })).toEqual({ op: 'merge', key: 'la', into: 'lb' });
    expect(speakerOpOf({ op: 'merge', key: 's27', into: 'l27' })).toEqual({ op: 'merge', key: 's27', into: 'l27' });
    expect(speakerOpOf({ op: 'rename', key: 'a', name: 3 })).toEqual({ op: 'rename', key: 'a', name: '' });
    expect(speakerOpOf({ op: 'me', key: 'la' })).toEqual({ op: 'me', key: 'la' });
    expect(speakerOpOf({ op: 'merge', key: 'la' })).toBeNull();
    expect(speakerOpOf({ op: 'merge', key: '__proto__', into: 'a' })).toBeNull();
    expect(speakerOpOf({ op: 'drop', key: 'a' })).toBeNull();
    expect(speakerOpOf(null)).toBeNull();
  });
});
