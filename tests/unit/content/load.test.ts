import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { reportLoad, waitForLoad } from '../../../src/main/content/load';
import { openContent } from '../../../src/main/content';
import { closeTab, openTab } from '../../../src/main/content/pleiad-host';

vi.mock('electron', () => ({ webFrameMain: { fromId: () => ({ url: '', parent: { url: 'tab1' } }) } }));
vi.mock('../../../src/main/ipc/handle', () => ({}));
vi.mock('../../../src/main/tools/registry', () => ({}));
vi.mock('../../../src/main/windows/main-window', () => ({ getMainWindow: () => null }));
vi.mock('../../../src/main/content/pleiad-host', () => ({
  addShown: (s: unknown) => s, forgetShown: vi.fn(), closeTab: vi.fn(), openTab: vi.fn(),
  openTabs: () => new Map(), allShown: () => [],
}));

it('ページの URL はタブを作らず専用ブラウザーへ案内する', async () => {
  const url = 'https://site.test/';
  for (const input of [{ url }, { file: url }, { html: url }]) {
    expect(await openContent(input)).toContain('agent-browser open');
  }
  expect(openTab).not.toHaveBeenCalled();
});

it('同じ窓の別タブは待ち続け、外部フレームが拒否されたタブだけ理由を返す', async () => {
  const contents = new EventEmitter() as Electron.WebContents;
  const watch = () => vi.fn();
  const first = waitForLoad(contents, 'a', 'tab1', watch);
  const second = waitForLoad(contents, 'b', 'tab2', watch);
  vi.mocked(openTab).mockReturnValueOnce(first);
  const result = openContent({ html: '<p>test</p>' });
  contents.emit('did-fail-load', {}, -1, 'ERR_BLOCKED_BY_CSP', 'https://site.test/', false, 1, 2);
  expect(await result).toMatch(/ERR_BLOCKED_BY_CSP.*agent-browser/);
  expect(closeTab).toHaveBeenCalledOnce();
  reportLoad('b', '');
  expect(await second).toBe('');
  expect(contents.listenerCount('did-fail-load')).toBe(0);
});

it('描画側の失敗と読み込み途中の終了を成功にしない', async () => {
  const contents = new EventEmitter() as Electron.WebContents;
  const wait = () => waitForLoad(contents, 'a', 'tab1', () => vi.fn());
  const failed = wait();
  reportLoad('a', 'PDF read failed');
  expect(await failed).toBe('PDF read failed');
  const closed = wait();
  contents.emit('destroyed');
  expect(await closed).toContain('閉じ');
});
