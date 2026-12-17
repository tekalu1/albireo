import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { aliasTarget, matchApp, normalizeAppName, scanShortcuts, startMenuDirs } from '../../../src/main/computer/platform/win32/apps';

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

test('日本語名・英語名・実行ファイル名のどれでも同じアプリに当たる', () => {
  expect(aliasTarget('ペイント')).toBe('paint');
  expect(aliasTarget('paint')).toBe('paint');
  expect(aliasTarget('Paint')).toBe('paint');
  expect(aliasTarget('mspaint')).toBe('paint');
  expect(aliasTarget('ＭＳＰＡＩＮＴ．ＥＸＥ')).toBe('paint');
  expect(aliasTarget('ペイント '.normalize('NFKC'))).toBe('paint');
  expect(aliasTarget('メモ帳')).toBe('notepad');
  expect(aliasTarget('Notepad')).toBe('notepad');
  expect(aliasTarget('電卓')).toBe('calculator');
  expect(aliasTarget('calculator')).toBe('calculator');
  expect(aliasTarget('エクスプローラー')).toBe('explorer');
  expect(aliasTarget('設定')).toBe('settings');
  expect(aliasTarget('ディスプレイ設定')).toBe('display');
  expect(aliasTarget('フォト')).toBe('photos');
  expect(aliasTarget('photos')).toBe('photos');
  expect(aliasTarget('謎のアプリ')).toBeUndefined();
  expect(normalizeAppName(' ペイント ')).toBe('ペイント');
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
