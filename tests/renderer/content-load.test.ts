// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { embedsExternalPage } from '../../src/renderer/pleiad-adapter/load';

it('外部ページの埋め込みを検出し、リンクとコード例は許す', () => {
  expect(embedsExternalPage('<iframe title="page" SRC=HTTPS://site.test/></iframe>')).toBe(true);
  expect(embedsExternalPage('<iframe src="//site.test"></iframe>')).toBe(true);
  expect(embedsExternalPage('<a href="https://site.test">link</a><!-- <iframe src="//site.test"> -->')).toBe(false);
  expect(embedsExternalPage('<script>const sample = \'<iframe src="//site.test">\'</script>')).toBe(false);
});
