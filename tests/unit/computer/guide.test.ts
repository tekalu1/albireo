// PowerShell の案内（src/main/computer/guide.ts）。既定の bash から powershell.exe を直接呼ばせず、shell: "powershell" へ向ける。
import { expect, test } from 'vitest';
import { powershellGuide } from '../../../src/main/computer/guide';

test('日本語の案内は shell: "powershell" を指し、powershell.exe の直接呼びを避けさせる', () => {
  const text = powershellGuide('ja');
  expect(text).toContain('shell: "powershell"');
  expect(text).toContain('文字化け');
  expect(text).toContain('powershell.exe を直接呼ばない');
});

test('英語の案内も同じ', () => {
  const text = powershellGuide('en');
  expect(text).toContain('shell: "powershell"');
  expect(text).toContain('Do not call powershell.exe');
});
