// 議事録の置き場所。この PC のデータの場所の notes/<id>.json に 1 ノート 1 ファイル（共有・同期はしない）。
// 書くときは一時ファイルに書いてから名前を替える（途中で落ちても前の中身が残る）。
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Note } from '@shared/notes';
import { matches } from './record';

const ID = /^[a-z0-9-]{1,64}$/i;

export function createNoteStore(dir: string) {
  const file = (id: string) => {
    if (!ID.test(id)) throw new Error('notes.badId');
    return join(dir, `${id}.json`);
  };
  const read = (path: string): Note | null => {
    try {
      const note = JSON.parse(readFileSync(path, 'utf8')) as Note;
      return note && note.v === 1 && typeof note.id === 'string' && Array.isArray(note.rows) ? note : null;
    } catch { return null; }
  };
  return {
    dir,
    get(id: string): Note | null {
      if (!ID.test(id)) return null;
      return read(file(id));
    },
    save(note: Note): void {
      mkdirSync(dir, { recursive: true });
      const target = file(note.id);
      const tmp = `${target}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(note));
      renameSync(tmp, target);
    },
    delete(id: string): void {
      if (ID.test(id)) rmSync(file(id), { force: true });
    },
    /** 新しい順。q があれば題・文字起こし・メモ・要約・話者の名前で絞る */
    list(q = ''): Note[] {
      let names: string[];
      try { names = readdirSync(dir).filter(n => n.endsWith('.json')); } catch { return []; }
      return names.map(n => read(join(dir, n))).filter((n): n is Note => !!n && matches(n, q))
        .sort((a, b) => b.startedAt - a.startedAt);
    },
  };
}

export type NoteStore = ReturnType<typeof createNoteStore>;
