// 議事録の話者分け（src/main/notes/diarize.ts）。声の特徴の群分けと、PC の音の行への当て直し
import { describe, expect, it } from 'vitest';
import type { Note, NoteRow } from '../../../src/shared/notes';
import { applyAssign, clusterVoices, planSystemSpeakers, unit, type Voice } from '../../../src/main/notes/diarize';
import { newNote } from '../../../src/main/notes/record';

// 2 人の声: 似た向きの特徴（少しだけずらす）
const voice = (who: 0 | 1, jitter: number, d = 3000): Voice => {
  const v = new Float32Array(8);
  v[who] = 1; v[2 + (jitter % 4)] = 0.1;
  return { e: unit(v), d };
};

describe('話者分け', () => {
  it('似た特徴を 1 つの群にまとめ、群の番号は最初に出た順', () => {
    expect(clusterVoices([voice(1, 0), voice(1, 1), voice(0, 2), voice(1, 3), voice(0, 0)])).toEqual([0, 0, 1, 0, 1]);
  });

  it('短い相づちは近い群へ寄せる', () => {
    const labels = clusterVoices([voice(0, 0), voice(0, 1), voice(1, 0), voice(1, 1), voice(1, 2, 300)]);
    expect(labels[4]).toBe(labels[2]);
  });

  it('PC の音の行を相手 A・B に分け、前のキーを引き継ぐ。手で直した行と話者は動かさない', () => {
    const sys = (id: string, vid: string, extra: Partial<NoteRow> = {}): NoteRow =>
      ({ id, at: 0, end: 1, source: 'system', speaker: 'a', text: id, vid, ...extra });
    let note: Note = { ...newNote('n', 'ja', 0), rows: [sys('r1', 'v1'), sys('r2', 'v2'), sys('r3', 'v3'), sys('r4', 'v4', { fixed: true })] };
    note.speakers.a = { label: 'A', source: 'system' };
    const voices = new Map([['v1', voice(0, 0)], ['v2', voice(1, 0, 5000)], ['v3', voice(0, 1)], ['v4', voice(1, 1)]]);
    const assign = planSystemSpeakers(note, voices);
    expect(assign).toEqual({ r2: 'b' });
    note = applyAssign(note, assign);
    expect(note.speakers.b).toEqual({ label: 'B', source: 'system' });
    expect(note.rows.find(r => r.id === 'r4')!.speaker).toBe('a');
    // 名前を付けた話者の行は、群が違っても動かさない
    note.speakers.b = { ...note.speakers.b, name: '鈴木', manual: true };
    expect(planSystemSpeakers(note, voices)).toEqual({});
  });

  it('特徴の無い行・1 行だけのときは何もしない', () => {
    const note = newNote('n', 'ja', 0);
    expect(planSystemSpeakers(note, new Map())).toEqual({});
  });
});
