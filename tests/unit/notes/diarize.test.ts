// 議事録の話者分け（src/main/notes/diarize.ts）。2 段のしきい値＋重心の守りでの群分けと、マイク・PC の音の行への当て直し
import { describe, expect, it } from 'vitest';
import type { Note, NoteRow } from '../../../src/shared/notes';
import { applyAssign, clusterVoices, MATCH_SIM, NEW_SPEAKER_SIM, planSpeakers, planSystemSpeakers, SHORT_ROW_MS, trackVoices, unit, type Voice } from '../../../src/main/notes/diarize';
import { applySpeakerOp, newNote, speakerName, WORDS } from '../../../src/main/notes/record';

const DIM = 16;
/** 軸 a の向きに cos、軸 b の向きに残りを持つ特徴（a と b が違えば、軸 a の声とのコサインがちょうど cos になる） */
const dir = (a: number, cos = 1, b = a + 1) => {
  const v = new Float32Array(DIM);
  v[a] = cos; if (cos < 1) v[b] = Math.sqrt(1 - cos * cos);
  return unit(v);
};
const say = (e: Float32Array, d = 3000): Voice => ({ e, d });
const dotp = (a: ArrayLike<number>, b: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

// 2 人の声: 似た向きの特徴（少しだけずらす）
const voice = (who: 0 | 1, jitter: number, d = 3000): Voice => {
  const v = new Float32Array(8);
  v[who] = 1; v[2 + (jitter % 4)] = 0.1;
  return { e: unit(v), d };
};

describe('話者分け（群分け）', () => {
  it('似た特徴を 1 つの群にまとめ、群の番号は最初に出た順', () => {
    expect(clusterVoices([voice(1, 0), voice(1, 1), voice(0, 2), voice(1, 3), voice(0, 0)])).toEqual([0, 0, 1, 0, 1]);
  });

  it('明らかに声の違う 2 人目は、4 秒待たずに 1 発言目（1.5 秒）から別の話者になる', () => {
    const a = dir(0), b = dir(5);
    expect(dotp(a, b)).toBeLessThan(NEW_SPEAKER_SIM);
    expect(clusterVoices([say(a, 3000), say(a, 2500), say(b, 1500)])).toEqual([0, 0, 1]);
    // その後の発言も、それぞれの話者へ
    expect(clusterVoices([say(a, 3000), say(b, 1500), say(a, 2000), say(b, 1800)])).toEqual([0, 1, 0, 1]);
  });

  it('短い相づちは、声が違って聞こえても新しい話者にせず、近い話者へ仮に入れて重心を動かさない', () => {
    const a = dir(0), odd = dir(7);
    const short = SHORT_ROW_MS - 400;
    const { labels, centers } = trackVoices([say(a), say(odd, short), say(odd, short), say(odd, short), say(odd, short)]);
    expect(labels).toEqual([0, 0, 0, 0, 0]);
    expect(centers).toHaveLength(1);
    expect(dotp(centers[0], a)).toBeCloseTo(1, 5);
    // 前の方式の例: 短い相づちは近い群へ寄せる
    const mixed = clusterVoices([voice(0, 0), voice(0, 1), voice(1, 0), voice(1, 1), voice(1, 2, 300)]);
    expect(mixed[4]).toBe(mixed[2]);
  });

  it('迷う声（0.40〜0.55）は 1 つでは分けず重心も動かさない。同じ系統が続けば新しい話者に上げ、前の発言も移す', () => {
    const a = dir(0), gray = dir(0, 0.48, 3);
    expect(dotp(a, gray)).toBeGreaterThanOrEqual(NEW_SPEAKER_SIM);
    expect(dotp(a, gray)).toBeLessThan(MATCH_SIM);
    const once = trackVoices([say(a), say(gray, 2000)]);
    expect(once.labels).toEqual([0, 0]);
    expect(once.centers).toHaveLength(1);
    expect(dotp(once.centers[0], a)).toBeCloseTo(1, 5);
    expect(clusterVoices([say(a), say(gray, 2000), say(gray, 2000)])).toEqual([0, 1, 1]);
  });

  it('迷う声でも、互いに似ていなければ（ばらつき）新しい話者にしない', () => {
    const a = dir(0), g1 = dir(0, 0.48, 3), g2 = dir(0, 0.48, 4);
    expect(dotp(g1, g2)).toBeLessThan(MATCH_SIM);
    expect(clusterVoices([say(a), say(g1, 2000), say(g2, 2000), say(a, 2000)])).toEqual([0, 0, 0, 0]);
  });

  it('相づちだけで始まった話者は、最初の確かな発言で重心を据え直す', () => {
    const a = dir(0), near = dir(0, 0.5, 2);
    const { labels, centers } = trackVoices([say(near, 600), say(a, 3000), say(a, 2000)]);
    expect(labels).toEqual([0, 0, 0]);
    expect(dotp(centers[0], a)).toBeCloseTo(1, 5);
  });
});

const row = (id: string, source: 'mic' | 'system', vid: string, extra: Partial<NoteRow> = {}): NoteRow =>
  ({ id, at: Number(id.slice(1)) * 1000, end: Number(id.slice(1)) * 1000 + 900, source, speaker: source === 'mic' ? 'me' : 'a', text: id, vid, ...extra });

describe('話者分け（行への当て直し）', () => {
  it('マイクの行も分ける: 1 人目は「自分」、2 人目からは「現地 A」…。PC の音の「相手 A」… とはキーも出し方も混ざらない', () => {
    const me = dir(0), local = dir(4), remote1 = dir(8), remote2 = dir(12);
    let note: Note = {
      ...newNote('n', 'ja', 0),
      rows: [row('r1', 'mic', 'v1'), row('r2', 'mic', 'v2'), row('r3', 'system', 'v3'), row('r4', 'system', 'v4'), row('r5', 'mic', 'v5')],
    };
    note.speakers.a = { label: 'A', source: 'system' };
    const voices = new Map([['v1', say(me)], ['v2', say(local, 1500)], ['v3', say(remote1)], ['v4', say(remote2, 1500)], ['v5', say(me)]]);
    const mic = planSpeakers(note, voices, 'mic');
    expect(mic).toEqual({ r2: 'la' });
    const sys = planSystemSpeakers(note, voices);
    expect(sys).toEqual({ r4: 'b' });
    note = applyAssign(note, { ...mic, ...sys });
    expect(note.speakers.la).toEqual({ label: 'A', source: 'mic' });
    expect(note.speakers.b).toEqual({ label: 'B', source: 'system' });
    expect(speakerName(note, 'me')).toBe('自分');
    expect(speakerName(note, 'la')).toBe('現地 A');
    expect(speakerName(note, 'a')).toBe('相手 A');
    expect(speakerName(note, 'b')).toBe('相手 B');
    expect(speakerName(note, 'la', WORDS.en)).toBe('Local A');
    // 同じ案をもう一度作っても動かない（録っている間に何度当て直しても揺れない）
    expect(planSpeakers(note, voices, 'mic')).toEqual({});
    expect(planSystemSpeakers(note, voices)).toEqual({});
  });

  it('手で直した行・名前を付けた話者は上書きせず、後から届く行はその話者の声へ寄せて分け続ける', () => {
    const me = dir(0), local = dir(4);
    let note: Note = { ...newNote('n', 'ja', 0), rows: [row('r1', 'mic', 'v1'), row('r2', 'mic', 'v2'), row('r3', 'mic', 'v3')] };
    const voices = new Map([['v1', say(me)], ['v2', say(local)], ['v3', say(me)]]);
    note = applyAssign(note, planSpeakers(note, voices, 'mic'));
    expect(note.rows.map(r => r.speaker)).toEqual(['me', 'la', 'me']);
    // 現地 A に名前を付ける → その時点の行は手で確かめた行になる
    note = applySpeakerOp(note, { op: 'rename', key: 'la', name: '佐藤' });
    expect(note.rows.find(r => r.id === 'r2')!.fixed).toBe(true);
    // 佐藤さんの次の発言（既定ではマイクの行は「自分」で入る）は、佐藤さんへ寄せる
    note = { ...note, rows: [...note.rows, row('r4', 'mic', 'v4')] };
    voices.set('v4', say(local, 1600));
    note = applyAssign(note, planSpeakers(note, voices, 'mic'));
    expect(note.rows.find(r => r.id === 'r4')!.speaker).toBe('la');
    expect(note.speakers.la.name).toBe('佐藤');
    // 手で直した行（声は自分に近くても、人が佐藤さんにまとめた行）は動かさない
    note = { ...note, rows: [...note.rows, row('r5', 'mic', 'v5')] };
    voices.set('v5', say(me));
    note = applySpeakerOp(note, { op: 'merge', key: 'me', into: 'la' });
    expect(note.rows.filter(r => r.source === 'mic').every(r => r.speaker === 'la' && r.fixed)).toBe(true);
    expect(planSpeakers(note, voices, 'mic')).toEqual({});
  });

  it('「自分にする」で入れ替えても、前の自分は「現地 B」になり、新しい行は声で分ける', () => {
    const me = dir(0), local = dir(4);
    let note: Note = { ...newNote('n', 'ja', 0), rows: [row('r1', 'mic', 'v1'), row('r2', 'mic', 'v2')] };
    const voices = new Map([['v1', say(me)], ['v2', say(local)]]);
    note = applyAssign(note, planSpeakers(note, voices, 'mic'));
    note = applySpeakerOp(note, { op: 'me', key: 'la' });
    expect(speakerName(note, 'la')).toBe('自分');
    expect(speakerName(note, 'me')).toBe('現地 B');
    note = { ...note, rows: [...note.rows, row('r3', 'mic', 'v3'), row('r4', 'mic', 'v4')] };
    voices.set('v3', say(local)); voices.set('v4', say(me));
    note = applyAssign(note, planSpeakers(note, voices, 'mic'));
    expect(note.rows.map(r => r.speaker)).toEqual(['me', 'la', 'la', 'me']);
  });

  it('PC の音の行の手で直した行は、群が違っても動かさない', () => {
    let note: Note = { ...newNote('n', 'ja', 0), rows: [row('r1', 'system', 'v1'), row('r2', 'system', 'v2'), row('r3', 'system', 'v3'), row('r4', 'system', 'v4', { fixed: true })] };
    note.speakers.a = { label: 'A', source: 'system' };
    const voices = new Map([['v1', voice(0, 0)], ['v2', voice(1, 0, 5000)], ['v3', voice(0, 1)], ['v4', voice(1, 1)]]);
    const assign = planSystemSpeakers(note, voices);
    expect(assign.r4).toBeUndefined();
    note = applyAssign(note, assign);
    // 手で a と確かめた r4 と同じ声の r2 は a、違う声の r1・r3 は新しい話者
    expect(note.rows.map(r => r.speaker)).toEqual(['b', 'a', 'b', 'a']);
  });

  it('特徴の無い行・1 行だけのときは何もしない', () => {
    const note = newNote('n', 'ja', 0);
    expect(planSystemSpeakers(note, new Map())).toEqual({});
    expect(planSpeakers({ ...note, rows: [row('r1', 'mic', 'v1')] }, new Map([['v1', say(dir(0))]]), 'mic')).toEqual({});
  });
});
