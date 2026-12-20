// プレビューの窓に人へ見える製品名は Albireo（Pleiad の写しの題を残さない）
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

const root = resolve(__dirname, '../../..');

it('OS の窓の題と画面の題が Albireo', async () => {
  const logic = (await import('../../../src/pleiad/desktop/preview-windows-logic.cjs')).default;
  const options = logic.windowOptions({ platform: 'win32', dark: false, bounds: {}, icon: '', preload: '' });
  expect(options.title).toBe('Albireo — Preview');
  for (const lang of ['en', 'ja']) {
    const tabs = JSON.parse(readFileSync(resolve(root, `src/pleiad/web/locales/${lang}/tabs.json`), 'utf8'));
    expect(tabs.address.windowTitle).toMatch(/^Albireo — /);
    expect(tabs.address.reasons['protected-data']).toContain('Albireo');
    expect(tabs.address.reasons['protected-data']).not.toContain('Pleiad');
  }
});
