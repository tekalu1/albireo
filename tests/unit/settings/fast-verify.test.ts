// 決定モデルの鍵の確認と保存（src/renderer/fast.js）：鍵は通ったが保存できなかったときを、通信の失敗と分ける
import { expect, it, vi } from 'vitest';

const invoke = vi.fn();
(globalThis as any).window = { albireo: { invoke, on: vi.fn(() => () => {}) } };
const { verifyFast } = await import('../../../src/renderer/fast.js');

it('鍵は通ったが保存できなかったときは、通信の失敗（net）ではなく保存の失敗（save）として返す', async () => {
  invoke.mockImplementation(async (ch: string) => {
    if (ch === 'fast:testKey') return { ok: true, ms: 120 };
    throw new Error('safeStorage is not available');
  });
  expect(await verifyFast('sk-test')).toEqual({ ok: false, error: 'save' });
});

it('鍵の確認そのものが届かないときは net', async () => {
  invoke.mockImplementation(async (ch: string) => {
    if (ch === 'fast:testKey') throw new Error('offline');
    return null;
  });
  expect(await verifyFast('sk-test')).toEqual({ ok: false, error: 'net' });
});

it('鍵が違うときは保存せず、その結果をそのまま返す', async () => {
  invoke.mockReset();
  invoke.mockResolvedValue({ ok: false, error: 'key' });
  expect(await verifyFast('sk-test')).toEqual({ ok: false, error: 'key' });
  expect(invoke).toHaveBeenCalledTimes(1);
});
