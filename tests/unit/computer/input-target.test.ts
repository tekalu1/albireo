import { expect, test } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createComputerService } = require('../../../src/pleiad/desktop/computer/service.cjs');

function inputResult(target: Record<string, unknown>, expectWindow: number) {
  let sent = false;
  const result = new Promise(resolve => {
    const service = createComputerService({
      post: resolve,
      backend: {
        listDisplays: () => [],
        cursor: () => ({ x: 0, y: 0 }),
        desktop: { check: () => ({ locked: false }) },
        apps: { inspectForeground: () => target },
        input: { validate() {}, perform() { sent = true; }, releaseAll: () => [] },
      },
    });
    service.handleMessage({ type: 'computer-call', id: 1, op: 'input',
      args: { actions: [{ type: 'key', combo: 'ctrl+s' }], expect: { pid: 1, hwnd: expectWindow } } });
  });
  return { result, sent: () => sent };
}

test('キー入力は、同じアプリでも前面の窓の番号が違えば送らない', async () => {
  const h = inputResult({ pid: 1, hwnd: 43, elevated: false }, 42);
  await expect(h.result).resolves.toMatchObject({ ok: false, error: { code: 'target_changed', done: 0 } });
  expect(h.sent()).toBe(false);
});

test('キー入力は、前面の窓の番号が expect と同じときだけ送る', async () => {
  const h = inputResult({ pid: 1, window: { id: 42, title: 'memo' }, elevated: false }, 42);
  await expect(h.result).resolves.toMatchObject({ ok: true });
  expect(h.sent()).toBe(true);
});

test('キー入力は、対象の窓が出したダイアログの番号を expect にしたとき、そのダイアログが前面なら送る', async () => {
  const h = inputResult({ pid: 1, hwnd: 43, elevated: false }, 43);
  await expect(h.result).resolves.toMatchObject({ ok: true });
  expect(h.sent()).toBe(true);
});
