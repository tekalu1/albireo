// 作業中の札の場所と文（computer/index.ts の toolActivity。承認済み 2026-12-17 の 01-activity）。
import { expect, test, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '', getAppPath: () => '', once: () => {} }, globalShortcut: { register: () => true, unregister: () => {} } }));
vi.mock('../../../src/main/computer/pleiad-host', () => ({ AGENT: {}, agentT: () => '', computerInstructions: () => '', createBrowserBridge: () => ({}), createComputerHost: () => ({}) }));
vi.mock('../../../src/main/store/settings', () => ({ loadSettings: vi.fn(() => ({ lang: 'ja' })) }));
vi.mock('../../../src/main/app-ipc', () => ({ getAppState: () => ({}), setAppState: () => {} }));
vi.mock('../../../src/main/stop-all', () => ({ registerStopHandler: () => {}, stopAll: () => {} }));
vi.mock('../../../src/main/ipc/handle', () => ({ broadcast: vi.fn(), handle: vi.fn() }));

import { loadSettings } from '../../../src/main/store/settings';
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

test('作業を失う操作の確認、探索の範囲、完了報告の条件を日英で伝える', () => {
  const ja = computerGuide();
  expect(ja).toContain('computer_paste で HTML');
  expect(ja).toContain('まず画面に見えているもの');
  expect(ja).toContain('未保存の変更は保存済みのファイルを読んでも分からない');
  expect(ja).toContain('画面かアプリの要素（computer_elements）で確かめ、結果が変わらない確認を繰り返さない');
  expect(ja).toContain('関係のないファイルやフォルダーは探さず、読まない');
  expect(ja).toContain('取り消せない場合だけ、先に返事で [[tone:ask]] を付けて聞き、答えを待つ');
  expect(ja).toContain('未保存の変更があるアプリや窓');
  expect(ja).toContain('頼まれた操作そのものは聞かずに進める');
  expect(ja).toContain('操作後の画面で結果を確かめる');
  expect(ja).toContain('まだ確かめていない');
  expect(ja).toContain('最後の編集後に撮った画面');
  expect(ja).toContain('保存状態も確認');
  expect(ja).toMatch(/入力候補.*Esc.*Backspace は使わない/);

  vi.mocked(loadSettings).mockReturnValueOnce({ ...loadSettings(), lang: 'en' });
  const en = computerGuide();
  expect(en).toContain('paste HTML with computer_paste');
  expect(en).toContain('Start with what is on screen');
  expect(en).toContain('The saved file cannot show unsaved changes in an open app');
  expect(en).toContain('check the screen or inspect the app with computer_elements');
  expect(en).toContain('avoid repeating the same check when the result stays the same');
  expect(en).toContain('Do not search or read unrelated files or folders');
  expect(en).toContain('unrequested action could lose work or cannot be undone');
  expect(en).toContain('[[tone:ask]] and wait for an answer');
  expect(en).toContain('Proceed without asking');
  expect(en).toContain('verify the outcome on the post-action screen');
  expect(en).toContain('I haven’t verified it yet');
  expect(en).toContain('exact text in a screenshot taken after the last edit');
  expect(en).toContain('Confirm the save status');
  expect(en).toMatch(/suggestions with Esc.*Never use Backspace/);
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
