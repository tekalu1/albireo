// 作業中の札の場所と文（computer/index.ts の toolActivity。承認済み 2026-12-17 の 01-activity）。
import { expect, test, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '', getAppPath: () => '', once: () => {} }, globalShortcut: { register: () => true, unregister: () => {} } }));
vi.mock('../../../src/main/computer/pleiad-host', () => ({ AGENT: {}, agentT: () => '', computerInstructions: () => '', createBrowserBridge: () => ({}), createComputerHost: () => ({}) }));
vi.mock('../../../src/main/store/settings', () => ({ loadSettings: () => ({ lang: 'ja' }) }));
vi.mock('../../../src/main/app-ipc', () => ({ getAppState: () => ({}), setAppState: () => {} }));
vi.mock('../../../src/main/stop-all', () => ({ registerStopHandler: () => {}, stopAll: () => {} }));
vi.mock('../../../src/main/ipc/handle', () => ({ broadcast: vi.fn(), handle: vi.fn() }));

import { computerGuide, toolActivity } from '../../../src/main/computer';

test('途中の判断で区切ること、ドラッグの方法と操作後の画面の添付を案内する', () => {
  const guide = computerGuide();
  expect(guide).toContain('画面が添えられていれば、その最新の画面を見て判断');
  expect(guide).toContain('情報が足りないときだけ screenshot');
  expect(guide).not.toContain('screenshot の後');
  expect(guide).toContain('そこで止めて確認');
  expect(guide).toContain('left_click_drag に start_coordinate と coordinate');
  expect(guide).not.toContain('{"action":"screenshot"}');
  expect(guide).toContain('PC 操作の結果には操作後の画面が添えられる');
  expect(guide).toContain('run に screenshot=true');
  expect(guide.startsWith('Albireo の主な仕事は、人の代わりに画面を操作すること。')).toBe(true);
  expect(guide).toContain('シェルは直さないので押す位置がずれる');
  expect(guide).not.toContain('シェルでマウス操作を書かない');
});

test('PC 操作・要素の道具はアプリで、文は AI が付けた title', () => {
  expect(toolActivity('left_click', { title: '保存を押す', coordinate: [1, 2] })).toEqual({ where: 'app', title: '保存を押す' });
  expect(toolActivity('computer_batch', { title: '表に入れる', actions: [{ action: 'type', title: '中の 1 件' }] })).toEqual({ where: 'app', title: '表に入れる' });
  expect(toolActivity('computer_click', { title: '  OK を押す  ', window: 1, n: 2 })).toEqual({ where: 'app', title: 'OK を押す' });
});

test('シェルは agent-browser で始まれば裏のブラウザー、ほかはアプリ', () => {
  expect(toolActivity('run', { command: 'agent-browser open https://example.com', title: 'ページを開く' })).toEqual({ where: 'browser', title: 'ページを開く' });
  expect(toolActivity('start', { command: '"C:/x/agent-browser.exe" snapshot -i', title: '画面を読む' })).toEqual({ where: 'browser', title: '画面を読む' });
  expect(toolActivity('run', { command: 'git status', title: '変更を見る' })).toEqual({ where: 'app', title: '変更を見る' });
  expect(toolActivity('run', { command: 'npx agent-browserish', title: 'x' }).where).toBe('app');
});

test('title の無い道具は文を返さない（札の文を替えない）', () => {
  expect(toolActivity('close_browser_window')).toEqual({ where: 'browser' });
  expect(toolActivity('list_downloads', {})).toEqual({ where: 'browser' });
  expect(toolActivity('list', {})).toEqual({ where: 'app' });
  expect(toolActivity('screenshot', {})).toEqual({ where: 'app', title: undefined });
});
