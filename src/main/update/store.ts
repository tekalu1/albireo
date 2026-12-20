// 更新の覚え書き（<userData>/update.json）。設定（settings.json）には混ぜない（設定の持ち主は単位 F）。
// - pending・from：入れ替わる版と、そのときの版。次の起動で「{版} にアップデートしました」と 1 回だけ言う
// - last：最後の更新（from → to）。次に更新するまで、設定のアップデートの画面に「{to} で変わったこと」（from より新しい版の分）を出す
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface UpdateStore {
  /** 次に入るはずの版（入れて再起動したとき・終了したときに書く）。まだ入れ替わっていなければ null */
  pending: string | null;
  tried?: boolean;
  /** pending を書いたときの版（更新する前の版）。無ければ null */
  from: string | null;
  /** 最後の更新。入れ替わったのを起動で確かめたときに書き、次の更新まで残す（字幕を見ても消さない） */
  last: { from: string; to: string } | null;
}

export const EMPTY_UPDATE_STORE: UpdateStore = { pending: null, from: null, last: null };

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

export function readUpdateStore(path: string): UpdateStore {
  try {
    if (!existsSync(path)) return { ...EMPTY_UPDATE_STORE };
    const raw = JSON.parse(readFileSync(path, 'utf8'));
    const lf = str(raw?.last?.from), lt = str(raw?.last?.to);
    return { ...(raw?.tried === true ? { tried: true } : {}), pending: str(raw?.pending), from: str(raw?.from), last: lf && lt ? { from: lf, to: lt } : null };
  } catch {
    return { ...EMPTY_UPDATE_STORE };
  }
}

export function writeUpdateStore(path: string, store: UpdateStore): void {
  try {
    mkdirSync(dirname(path), { recursive: true });
    // 途中で落ちても壊れないよう、別の名前に書いてから置き換える
    writeFileSync(`${path}.tmp`, JSON.stringify(store, null, 2));
    renameSync(`${path}.tmp`, path);
  } catch {
    // 書けなくても更新そのものは続ける（次の起動で字幕が出ないだけ）
  }
}

/**
 * 起動したときに、更新後の字幕を出す版と、アップデートの画面の「変わったこと」の起点を決める。
 * pending が今の版と同じなら updated = pending（字幕を出す）、from があれば last = { from, to: 今の版 }。
 * pending が今の版より古ければ用済みとして消す。新しければ、まだ入れ替わっていないので残しておく。
 * lastFrom は last が今の版への更新のときだけ（その後にほかの手段で入れ替わっていれば出さない）。
 */
export function resolveUpdated(
  store: UpdateStore,
  current: string,
  compare: (a: string, b: string) => number | null,
): { store: UpdateStore; updated: string | null; failed?: boolean; lastFrom: string | null } {
  let next = store, updated: string | null = null;
  if (store.pending === current) {
    updated = store.pending;
    const order = store.from ? compare(store.from, current) : null;
    if (store.from && order !== null && order < 0) next = { ...store, last: { from: store.from, to: current } };
  } else if (store.pending) {
    const order = compare(store.pending, current);
    if (order !== null && order < 0) next = { ...store, pending: null, from: null };
  }
  const lastFrom = next.last && next.last.to === current ? next.last.from : null;
  // 手動で再起動した直後だけ判定する。遅れて入ったときのために pending は残す。
  if (store.tried) {
    next = { ...next };
    delete next.tried;
    if (store.from === current && store.pending && (compare(store.pending, current) ?? 0) > 0) {
      return { store: next, updated, lastFrom, failed: true };
    }
  }
  return { store: next, updated, lastFrom };
}

/** 入れて再起動する・終了で入るときに覚える（今の版を from に） */
export const rememberPending = (store: UpdateStore, version: string, current: string, tried?: boolean): UpdateStore =>
  ({ ...store, pending: version, from: current, tried });

/** 更新後の字幕を見た：pending と from を消す（last は次の更新まで残す） */
export const clearPending = (store: UpdateStore, current: string): UpdateStore =>
  store.pending === current ? { ...store, pending: null, from: null } : store;
