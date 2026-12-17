import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { matchApp, normalizeAppName, scanShortcuts, startMenuDirs } from '../../../src/main/computer/platform/win32/apps';

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

test('比較用の正規化は全角・空白・.exe・引用符の違いを無視する（固定の別名一覧は持たない）', () => {
  expect(normalizeAppName(' ペイント ')).toBe('ペイント');
  expect(normalizeAppName('ＭＳＰＡＩＮＴ．ＥＸＥ')).toBe('mspaint');
  expect(normalizeAppName('「Paint」')).toBe('paint');
});

test('スタートメニューの .lnk を集め、日本語名・英語名の部分一致で選ぶ', () => {
  const root = mkdtempSync(join(tmpdir(), 'albireo-apps-'));
  dirs.push(root);
  const programs = join(root, 'Programs');
  mkdirSync(join(programs, 'アクセサリ'), { recursive: true });
  writeFileSync(join(programs, 'アクセサリ', 'ペイント.lnk'), '');
  writeFileSync(join(programs, 'アクセサリ', 'メモ帳.lnk'), '');
  writeFileSync(join(programs, 'Uninstall 謎ツール.lnk'), '');
  writeFileSync(join(programs, '謎ツール 2026.lnk'), '');
  writeFileSync(join(programs, 'readme.txt'), '');
  const entries = scanShortcuts([programs]);
  expect(entries.map(e => e.name).sort()).toEqual(['ペイント', 'メモ帳', '謎ツール 2026'].sort());
  expect(matchApp('ペイント', entries)).toMatchObject({ kind: 'shortcut', name: 'ペイント' });
  expect(matchApp('メモ帳', entries)).toMatchObject({ name: 'メモ帳' });
  expect(matchApp('謎ツール', entries)).toMatchObject({ name: '謎ツール 2026' });
  expect(matchApp('存在しない', entries)).toBeUndefined();
  expect(scanShortcuts([join(root, 'missing')])).toEqual([]);
});

test('完全一致を前方一致・部分一致より優先し、同じなら短い名前を選ぶ', () => {
  const entries = [
    { kind: 'uwp' as const, name: 'ペイント 3D', appId: 'a' },
    { kind: 'uwp' as const, name: 'ペイント', appId: 'b' },
    { kind: 'uwp' as const, name: 'ペイント プレビュー', appId: 'c' },
  ];
  expect(matchApp('ペイント', entries)).toMatchObject({ appId: 'b' });
  expect(matchApp('ペイント3D', entries)).toMatchObject({ appId: 'a' });
  expect(matchApp('プレビュー', entries)).toMatchObject({ appId: 'c' });
});

test('スタートメニューの場所は利用者と全利用者の Programs を指す', () => {
  expect(startMenuDirs({ APPDATA: 'C:/Users/a/AppData/Roaming', ProgramData: 'C:/ProgramData' })).toEqual([
    join('C:/Users/a/AppData/Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    join('C:/ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
  ]);
});
