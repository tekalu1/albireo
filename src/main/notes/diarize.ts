// 議事録の「話者を分ける」: 行ごとの声の特徴（話者の埋め込み。音ではない）を話し手ごとの群にまとめ、行に話し手のキーを当てる。
// Pleiad（OzEngineJP/pleiad）の core/notetaker/diarize.mjs（Apache-2.0）から移植。まとめ方（long1s @ 0.55）はそのまま。
// Albireo では録っている間に何度も当て直す（リアルタイム）ので、前に当てたキーを群の多数で引き継ぎ、手で直した行・話者は動かさない。
// マイクの行は「自分」のまま（PC の音の行だけを分ける。マイクはエコーキャンセルを掛けた自分の声）。
import type { Note } from '@shared/notes';
import { freeKey, SELF_KEY } from './record';

export const CLUSTER_THRESHOLD = 0.55;
export const LONG_ROW_MS = 1000;
export const MIN_CLUSTER_MS = 4000;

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

/** 平均連結の木（NN-chain。O(n²)）。返すのは [a, b, 距離] のつなぎの並び（距離の小さい順） */
function linkage(vectors: ArrayLike<number>[]): [number, number, number][] {
  const n = vectors.length;
  const D = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) D[i * n + j] = D[j * n + i] = 1 - dot(vectors[i], vectors[j]);
  const size = new Int32Array(n).fill(1);
  const active = new Uint8Array(n).fill(1);
  const merges: [number, number, number][] = [];
  const chain: number[] = [];
  for (let alive = n; alive > 1;) {
    if (!chain.length) chain.push(active.indexOf(1));
    const a = chain[chain.length - 1];
    const prev = chain.length >= 2 ? chain[chain.length - 2] : -1;
    let best = prev, bd = prev >= 0 ? D[a * n + prev] : Infinity;
    for (let j = 0; j < n; j++) if (active[j] && j !== a && D[a * n + j] < bd) { bd = D[a * n + j]; best = j; }
    if (best !== prev) { chain.push(best); continue; }
    chain.pop(); chain.pop();
    const na = size[a], nb = size[prev];
    for (let k = 0; k < n; k++) {
      if (!active[k] || k === a || k === prev) continue;
      D[a * n + k] = D[k * n + a] = (na * D[a * n + k] + nb * D[prev * n + k]) / (na + nb);
    }
    active[prev] = 0;
    size[a] = na + nb;
    alive--;
    merges.push([a, prev, bd]);
  }
  return merges.sort((x, y) => x[2] - y[2]);
}

function cut(n: number, merges: [number, number, number][], threshold: number): number[] {
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (x: number) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (const [a, b, h] of merges) { if (h > 1 - threshold) break; parent[find(b)] = find(a); }
  const dense = new Map<number, number>();
  return Array.from({ length: n }, (_, i) => { const r = find(i); if (!dense.has(r)) dense.set(r, dense.size); return dense.get(r)!; });
}

function centroids(vectors: ArrayLike<number>[], labels: number[], k: number): Float32Array[] {
  const sums = Array.from({ length: k }, () => new Float64Array(vectors[0].length));
  vectors.forEach((v, i) => { const s = sums[labels[i]]; for (let d = 0; d < v.length; d++) s[d] += v[d]; });
  return sums.map(unit);
}

const nearest = (vector: ArrayLike<number>, centers: Float32Array[], among = centers.map((_, i) => i)) => {
  let best = among[0], score = -Infinity;
  for (const c of among) { const s = dot(vector, centers[c]); if (s > score) { score = s; best = c; } }
  return best;
};

/** 声の特徴を群に分ける。返すのは items と同じ順の群の番号（0 から、最初に出た順） */
export function clusterVoices(items: Voice[], { threshold = CLUSTER_THRESHOLD } = {}): number[] {
  if (!items.length) return [];
  const longs = items.map((item, i) => item.d >= LONG_ROW_MS ? i : -1).filter(i => i >= 0);
  // 長い行が 1 つも無ければ、全部の行でまとめる（短い相づちだけの会議）
  const base = longs.length ? longs : items.map((_, i) => i);
  const vectors = base.map(i => items[i].e);
  let labels = base.length > 1 ? cut(base.length, linkage(vectors), threshold) : [0];
  const k = Math.max(...labels) + 1;
  const voiced = new Float64Array(k);
  base.forEach((i, j) => { voiced[labels[j]] += items[i].d; });
  const big = [...voiced.keys()].filter(c => voiced[c] >= MIN_CLUSTER_MS);
  if (big.length && big.length < k) {
    const centers = centroids(vectors, labels, k);
    labels = labels.map(c => voiced[c] >= MIN_CLUSTER_MS ? c : nearest(centers[c], centers, big));
  }
  const centers = centroids(vectors, labels, k);
  const full = new Array<number>(items.length).fill(-1);
  base.forEach((i, j) => { full[i] = labels[j]; });
  const present = [...new Set(labels)];
  for (let i = 0; i < items.length; i++) if (full[i] < 0) full[i] = nearest(items[i].e, centers, present);
  const order = new Map<number, number>();
  return full.map(c => { if (!order.has(c)) order.set(c, order.size); return order.get(c)!; });
}

/**
 * PC の音の行に話者のキーを当てる案（行の id → キー）。
 * - 声の特徴（vid → Voice）がある行だけを分ける。手で直した行（fixed）と、手で直した話者（manual）の行は動かさない
 * - 群ごとに、今その群の行に付いているキーの多数を引き継ぐ（大きい群から順に、まだ使っていないキー）。新しい群には空いたキー（a, b, c …）
 * - 群が 1 つなら今のキーのまま（話者が 1 人のうちは「相手 A」のまま）
 */
export function planSystemSpeakers(note: Pick<Note, 'rows' | 'speakers'>, voices: ReadonlyMap<string, Voice>): Record<string, string> {
  const manual = (key: string) => !!note.speakers[key]?.manual;
  const items = note.rows.filter(row => row.source === 'system' && row.vid && voices.has(row.vid) && !row.fixed && !manual(row.speaker));
  if (items.length < 2) return {};
  const labels = clusterVoices(items.map(row => voices.get(row.vid!)!));
  const k = Math.max(...labels) + 1;
  const members = Array.from({ length: k }, () => [] as typeof items);
  items.forEach((row, i) => members[labels[i]].push(row));
  const keys = new Array<string | null>(k).fill(null);
  const taken = new Set<string>();
  const bySize = [...members.keys()].sort((a, b) => members[b].length - members[a].length);
  for (const c of bySize) {
    const counts = new Map<string, number>();
    for (const row of members[c]) if (row.speaker !== SELF_KEY) counts.set(row.speaker, (counts.get(row.speaker) ?? 0) + 1);
    const best = [...counts].filter(([key]) => !taken.has(key) && !manual(key)).sort((a, b) => b[1] - a[1])[0];
    if (best) { keys[c] = best[0]; taken.add(best[0]); }
  }
  const used = new Set([...Object.keys(note.speakers), ...taken, SELF_KEY]);
  for (const c of bySize) if (keys[c] === null) { const key = freeKey(used); used.add(key); keys[c] = key; }
  const assign: Record<string, string> = {};
  items.forEach((row, i) => { const key = keys[labels[i]]!; if (key !== row.speaker) assign[row.id] = key; });
  return assign;
}

/** 案を当てる。新しく出たキーは話者に足し（札は A, B …）、行が 1 つも無くなった自動の話者（manual でない相手）は外す */
export function applyAssign(note: Note, assign: Record<string, string>): Note {
  if (!Object.keys(assign).length) return note;
  const rows = note.rows.map(row => assign[row.id] ? { ...row, speaker: assign[row.id] } : row);
  const speakers = { ...note.speakers };
  for (const key of new Set(Object.values(assign))) {
    if (!speakers[key]) speakers[key] = { label: /^[a-z]$/.test(key) ? key.toUpperCase() : key.replace(/^s/, ''), source: 'system' };
  }
  const present = new Set(rows.map(row => row.speaker));
  for (const [key, s] of Object.entries(speakers)) {
    if (key !== note.me && key !== SELF_KEY && !s.manual && !present.has(key)) delete speakers[key];
  }
  return { ...note, rows, speakers };
}
