// 議事録の「話者を分ける」: 行ごとの声の特徴（話者の埋め込み。音ではない）を話し手ごとの群にまとめ、行に話し手のキーを当てる。
// 出どころは Pleiad（OzEngineJP/pleiad）の core/notetaker/diarize.mjs（Apache-2.0、commit fa5c77882）。Albireo では録っている間に何度も当て直す（リアルタイム）ので、
// まとめ方を「時刻の順に 1 発言ずつ見る 2 段のしきい値＋重心の守り」に替えた（Pleiad の「声の合計 4 秒未満の群は寄せる」は使わない）。
// - はっきり別の声（いちばん近い話者との類似度が NEW_SPEAKER_SIM 未満）: 短い相づちでなければ、その 1 発言目から新しい話者にする
// - 迷う声（NEW_SPEAKER_SIM〜MATCH_SIM）と、ごく短い発言（SHORT_ROW_MS 未満）: いちばん近い話者へ仮に入れ、その話者の重心は動かさない
// - 迷う声が続き、互いに似ている（MATCH_SIM 以上）ものが PROMOTE_ROWS 個そろい、その平均がどの話者とも MATCH_SIM 未満なら、新しい話者に上げる
// マイクと PC の音は別々に分ける（キーも別。マイクは「自分」「現地 A」…、PC の音は「相手 A」…）。
// 前に当てたキーは群の多数で引き継ぎ、手で直した行（fixed）は動かさず、その行の声を、その話者の群の土台にする。
import type { Note, NoteSource } from '@shared/notes';
import { freeKey, keyLabel, SELF_KEY } from './record';

/** これ以上似ていれば同じ話者（Pleiad の long1s @ 0.55 と同じ値） */
export const MATCH_SIM = 0.55;
/** これより似ていなければ、はっきり別の話者 */
export const NEW_SPEAKER_SIM = 0.4;
/** これより短い発言（相づち）は、声の特徴が揺れるので仮に入れるだけ（重心を動かさない・新しい話者にしない） */
export const SHORT_ROW_MS = 1200;
/** 迷う声が、互いに似たものでこれだけそろったら新しい話者に上げる */
export const PROMOTE_ROWS = 2;
/** 上げる候補として覚えておく迷う声の数（古いものから忘れる） */
const PENDING_KEEP = 32;

export interface Voice {
  /** 長さ 1 にそろえた特徴 */
  e: ArrayLike<number>;
  /** 声のあった ms */
  d: number;
}

const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/** 長さ 1 にそろえる（コサインを内積で測るため） */
export function unit(vector: ArrayLike<number>): Float32Array {
  let n = 0;
  for (let i = 0; i < vector.length; i++) n += vector[i] * vector[i];
  n = Math.sqrt(n) || 1;
  const out = new Float32Array(vector.length);
  for (let i = 0; i < vector.length; i++) out[i] = vector[i] / n;
  return out;
}

interface Cluster {
  /** 特徴 × 声の長さの和（重心はこれを長さ 1 にしたもの） */
  sum: Float64Array;
  center: Float32Array;
  /** 重心に入れた、確かな発言の声の長さ（0 なら仮の重心） */
  solid: number;
}

const weight = (v: Voice) => Math.max(1, v.d);

function grow(c: Cluster, v: Voice) {
  const w = weight(v);
  for (let d = 0; d < c.sum.length; d++) c.sum[d] += v.e[d] * w;
  c.center = unit(c.sum);
  c.solid += v.d;
}

function made(voices: Voice[], solid: boolean): Cluster {
  const c: Cluster = { sum: new Float64Array(voices[0].e.length), center: new Float32Array(voices[0].e.length), solid: 0 };
  for (const v of voices) grow(c, v);
  if (!solid) c.solid = 0;
  return c;
}

function closest(v: ArrayLike<number>, clusters: Cluster[]): [number, number] {
  let best = -1, score = -Infinity;
  clusters.forEach((c, i) => { const s = dot(v, c.center); if (s > score) { score = s; best = i; } });
  return [best, score];
}

/**
 * 声の特徴を、時刻の順に 1 つずつ群に分ける（同じ入力なら同じ結果。録っている間に何度呼んでも、前の発言の群は後の発言でしか変わらない）。
 * locks[i] が数なら、その発言は手で直した発言で、群 locks[i] に固定する（その群の重心の土台にする。番号は 0 から詰めて振る）。
 * 返すのは群の番号（固定の群が 0 … L-1、新しい群はその後に出た順）と、群の重心
 */
export function trackVoices(items: Voice[], locks: (number | undefined)[] = []): { labels: number[]; centers: Float32Array[] } {
  const labels = new Array<number>(items.length).fill(-1);
  const clusters: Cluster[] = [];
  const fixed = new Map<number, Voice[]>();
  items.forEach((v, i) => {
    const lock = locks[i];
    if (lock === undefined) return;
    labels[i] = lock;
    fixed.set(lock, [...(fixed.get(lock) ?? []), v]);
  });
  const lockCount = fixed.size ? Math.max(...fixed.keys()) + 1 : 0;
  for (let c = 0; c < lockCount; c++) {
    const vs = fixed.get(c);
    clusters.push(vs ? made(vs, true) : { sum: new Float64Array(items[0].e.length), center: new Float32Array(items[0].e.length), solid: 0 });
  }
  let pending: number[] = [];
  const open = (members: number[]) => {
    clusters.push(made(members.map(i => items[i]), true));
    for (const i of members) labels[i] = clusters.length - 1;
  };
  items.forEach((v, i) => {
    if (locks[i] !== undefined) return;
    const short = v.d < SHORT_ROW_MS;
    if (!clusters.length) { clusters.push(made([v], !short)); labels[i] = 0; return; }
    const [best, score] = closest(v.e, clusters);
    if (!short && score < NEW_SPEAKER_SIM) { open([i]); return; }
    labels[i] = best;
    if (short) return;
    // まだ仮の重心（相づちだけで始まった群）なら、はっきり別でない確かな発言で重心を据え直す
    if (score >= MATCH_SIM || clusters[best].solid === 0) {
      if (clusters[best].solid === 0) clusters[best] = made([v], true); else grow(clusters[best], v);
      return;
    }
    // 迷う声: 重心は動かさず、前の迷う声と互いに似たものがそろえば新しい話者に上げる
    const group = pending.filter(j => dot(items[j].e, v.e) >= MATCH_SIM);
    if (group.length + 1 >= PROMOTE_ROWS) {
      const members = [...group, i];
      const mean = made(members.map(j => items[j]), true).center;
      if (closest(mean, clusters)[1] < MATCH_SIM) {
        open(members);
        pending = pending.filter(j => !group.includes(j));
        return;
      }
    }
    pending.push(i);
    if (pending.length > PENDING_KEEP) pending = pending.slice(-PENDING_KEEP);
  });
  return { labels, centers: clusters.map(c => c.center) };
}

/** 声の特徴を群に分ける。返すのは items と同じ順の群の番号（0 から、最初に出た順） */
export function clusterVoices(items: Voice[]): number[] {
  const order = new Map<number, number>();
  return trackVoices(items).labels.map(c => { if (!order.has(c)) order.set(c, order.size); return order.get(c)!; });
}

/**
 * 1 つの出どころ（マイクか PC の音）の行に話者のキーを当てる案（行の id → キー）。
 * - 声の特徴（vid → Voice）がある行だけを分ける。手で直した行（fixed）は動かさず、その話者の群の土台にする
 * - 群ごとに、今その群の行に付いているキーの多数を引き継ぐ（最初に出た群から順に、まだ使っていないキー）。新しい群には空いたキー
 *   （PC の音は a, b …＝相手 A・B、マイクは la, lb …＝現地 A・B）。マイクの最初の群は、多数の引き継ぎで「自分」（me）になる
 * - 群が 1 つなら今のキーのまま
 */
export function planSpeakers(note: Pick<Note, 'rows' | 'speakers'>, voices: ReadonlyMap<string, Voice>, source: Exclude<NoteSource, 'memo'>): Record<string, string> {
  const rows = note.rows.filter(row => row.source === source && row.vid && voices.has(row.vid));
  if (!rows.some(row => !row.fixed)) return {};
  // 手で直した行の話者ごとに、固定の群を作る
  const lockOf = new Map<string, number>();
  const locks = rows.map(row => {
    if (!row.fixed) return undefined;
    if (!lockOf.has(row.speaker)) lockOf.set(row.speaker, lockOf.size);
    return lockOf.get(row.speaker);
  });
  const { labels, centers } = trackVoices(rows.map(row => voices.get(row.vid!)!), locks);
  const k = centers.length;
  if (k < 2 && !lockOf.size) return {};
  const keys = new Array<string | null>(k).fill(null);
  const taken = new Set<string>();
  for (const [key, c] of lockOf) { keys[c] = key; taken.add(key); }
  const firstSeen = [...new Set(labels)];
  for (const c of firstSeen) {
    if (keys[c] !== null) continue;
    const counts = new Map<string, number>();
    rows.forEach((row, i) => { if (labels[i] === c) counts.set(row.speaker, (counts.get(row.speaker) ?? 0) + 1); });
    const best = [...counts].filter(([key]) => !taken.has(key) && (source === 'mic' || key !== SELF_KEY)).sort((a, b) => b[1] - a[1])[0];
    if (best) { keys[c] = best[0]; taken.add(best[0]); }
  }
  const used = new Set([...Object.keys(note.speakers), ...taken, SELF_KEY]);
  for (const c of firstSeen) if (keys[c] === null) { const key = freeKey(used, source); used.add(key); keys[c] = key; }
  const assign: Record<string, string> = {};
  rows.forEach((row, i) => { const key = keys[labels[i]]!; if (!row.fixed && key !== row.speaker) assign[row.id] = key; });
  return assign;
}

/** PC の音の行の案（planSpeakers の PC の音の分） */
export const planSystemSpeakers = (note: Pick<Note, 'rows' | 'speakers'>, voices: ReadonlyMap<string, Voice>) => planSpeakers(note, voices, 'system');

/** 案を当てる。新しく出たキーは話者に足し（札は A, B …）、行が 1 つも無くなった自動の話者（manual でない、自分でない話者）は外す */
export function applyAssign(note: Note, assign: Record<string, string>): Note {
  if (!Object.keys(assign).length) return note;
  const rows = note.rows.map(row => assign[row.id] ? { ...row, speaker: assign[row.id] } : row);
  const speakers = { ...note.speakers };
  for (const [id, key] of Object.entries(assign)) {
    if (speakers[key]) continue;
    const source = rows.find(row => row.id === id)?.source === 'mic' ? 'mic' as const : 'system' as const;
    speakers[key] = { label: keyLabel(key), source };
  }
  const present = new Set(rows.map(row => row.speaker));
  for (const [key, s] of Object.entries(speakers)) {
    if (key !== note.me && key !== SELF_KEY && !s.manual && !present.has(key)) delete speakers[key];
  }
  return { ...note, rows, speakers };
}
