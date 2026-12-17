// 更新の覚え書き（<userData>/update.json）。次の起動で「{版} にアップデートしました」と 1 回だけ言うために、
// 入れ替わる版（pending）を残す。設定（settings.json）には混ぜない（設定の持ち主は単位 F）。
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface UpdateStore {
  /** 次に入るはずの版（入れて再起動したとき・終了したときに書く）。まだ入れ替わっていなければ null */
  pending: string | null;
}

export function readUpdateStore(path: string): UpdateStore {
  try {
    if (!existsSync(path)) return { pending: null };
    const raw = JSON.parse(readFileSync(path, 'utf8'));
    return { pending: typeof raw?.pending === 'string' && raw.pending ? raw.pending : null };
  } catch {
    return { pending: null };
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
 * 起動したときに、更新後の字幕を出す版を決める。
 * pending が今の版と同じなら updated = pending（字幕を出す）。今の版より古ければ用済みとして消す。
 * 今の版より新しければ、まだ入れ替わっていないので残しておく。
 */
export function resolveUpdated(store: UpdateStore, current: string, compare: (a: string, b: string) => number | null): { store: UpdateStore; updated: string | null } {
  if (!store.pending) return { store, updated: null };
  if (store.pending === current) return { store, updated: store.pending };
  const order = compare(store.pending, current);
  if (order !== null && order < 0) return { store: { pending: null }, updated: null };
  return { store, updated: null };
}
