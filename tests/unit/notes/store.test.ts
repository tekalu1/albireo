// 議事録の置き場所（src/main/notes/store.ts）と、議事録の設定の既定
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NOTES_DEFAULTS, notesSettings } from '../../../src/shared/settings';
import { addRow, newNote } from '../../../src/main/notes/record';
import { createNoteStore } from '../../../src/main/notes/store';

const dirs: string[] = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'albireo-notes-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('議事録の置き場所', () => {
  it('1 ノート 1 ファイルで書き、一時ファイルを残さない。一覧は新しい順で、検索で絞れる', () => {
    const dir = temp();
    const store = createNoteStore(join(dir, 'notes'));
    store.save(addRow(newNote('old', 'ja', 1000, '古い会議'), { id: 'r1', at: 0, end: 1, source: 'mic', speaker: 'me', text: '予算の話' }));
    store.save(newNote('new', 'ja', 2000, '新しい会議'));
    expect(readdirSync(join(dir, 'notes')).sort()).toEqual(['new.json', 'old.json']);
    expect(store.list().map(n => n.id)).toEqual(['new', 'old']);
    expect(store.list('予算').map(n => n.id)).toEqual(['old']);
    expect(store.get('old')?.title).toBe('古い会議');
    store.delete('old');
    expect(store.get('old')).toBeNull();
  });

  it('壊れたファイル・おかしな id は読まない', () => {
    const dir = temp();
    const store = createNoteStore(dir);
    writeFileSync(join(dir, 'bad.json'), '{');
    expect(store.list()).toEqual([]);
    expect(store.get('../x')).toBeNull();
    expect(() => store.save({ ...newNote('a/b', 'ja', 0) })).toThrow();
  });

  it('設定の既定は PC の音・自動要約・話者分けがすべて ON', () => {
    expect(NOTES_DEFAULTS).toEqual({ system: true, summary: true, split: true });
    const call = { micOnAtStart: true, stt: 'auto', tts: 'supertonic', speed: 'mid', barge: true } as const;
    expect(notesSettings({ call })).toEqual(NOTES_DEFAULTS);
    expect(notesSettings({ call: { ...call, notes: { system: false, summary: true, split: false } } })).toMatchObject({ system: false, split: false });
  });
});
