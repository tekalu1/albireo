import { expect, it, vi } from 'vitest';
import { openContent } from '../../../src/main/content';
import { embedsExternalPage, externalPage } from '../../../src/main/content/external';
import { showTab } from '../../../src/main/content/pleiad-host';

vi.mock('../../../src/main/ipc/handle', () => ({}));
vi.mock('../../../src/main/tools/registry', () => ({}));
vi.mock('../../../src/main/windows/main-window', () => ({}));
vi.mock('../../../src/main/content/pleiad-host', () => ({ addShown: vi.fn(), showTab: vi.fn() }));

it('外部ページは窓を作る前に専用ブラウザーへ案内する', async () => {
  const url = 'https://site.test/';
  for (const input of [{ url }, { file: url }, { html: url }, { html: '<iframe title="page" SRC=HTTPS://site.test/></iframe>' }]) {
    expect(await openContent(input)).toBe(externalPage);
  }
  expect(externalPage).toContain('agent-browser open');
  expect(showTab).not.toHaveBeenCalled();
});

it('外部ページを読む iframe と frame を見分ける', () => {
  expect(embedsExternalPage('<iframe src="//site.test"></iframe>')).toBe(true);
  expect(embedsExternalPage("<frame title='a > b' src = ' http://site.test'>")).toBe(true);
  expect(embedsExternalPage('<iframe src="local"></iframe><iframe src="https://site.test"></iframe>')).toBe(true);
});

it('リンク、コード例、src 以外の属性は外部ページとして扱わない', () => {
  expect(embedsExternalPage('<a href="https://site.test">link</a><!-- <iframe src="//site.test"> -->')).toBe(false);
  expect(embedsExternalPage('<script>const sample = \'<iframe src="//site.test">\'</script>')).toBe(false);
  expect(embedsExternalPage('<style>p::after{content:"<frame src=//site.test>"}</style>')).toBe(false);
  expect(embedsExternalPage('<iframe data-src="//site.test" title="src=//site.test"></iframe>')).toBe(false);
  expect(embedsExternalPage('<iframe src="//site.test" srcdoc="hello"></iframe>')).toBe(false);
});
