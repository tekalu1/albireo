import { expect, it, vi } from 'vitest';
import { createComputerBridge } from '../../../src/pleiad/core/computer-bridge.mjs';
import { createComputerLock } from '../../../src/pleiad/core/computer-use/lock.mjs';
import { createActions } from '../../../src/pleiad/core/computer-use/actions.mjs';
import { FAKE_APPS, fakeComputerDriver } from '../../../src/pleiad/core/computer-use/driver.mjs';
import { SETTLE } from '../../../src/pleiad/core/computer-use/settle.mjs';

function fixture() {
  const driver = fakeComputerDriver();
  const actions = createActions({ driver, shots: {}, access: {}, askPermission: vi.fn(), translate: vi.fn() });
  const ctx = { turnId: 'turn', binding: { display: 2 }, t: {}, locale: 'en' };
  return { driver, ctx, actions };
}

it('自動添付は通常の撮影と同じ制限を受け、ファイルを残さない', async () => {
  const driver = fakeComputerDriver();
  const save = vi.fn();
  const bridge = createComputerBridge({ driver, lock: createComputerLock(), shots: { save },
    access: { getPrefs: async () => ({ computerUse: { enabled: true } }) },
    askPermission: vi.fn(), translate: vi.fn(), decider: {} });
  const connection = bridge.open({ origin: '', locale: 'en', agent: { label: 'test' },
    delivery: {}, token: undefined, owner: async () => ({ turnId: 'turn', sessionId: 'test', signal: new AbortController().signal }) });
  try {
    expect(await connection.captureScreen()).toMatchObject({ isError: false, content: [{ type: 'text' }, { type: 'image' }] });
    driver.setForeground(FAKE_APPS.terminal);
    expect(await connection.captureScreen()).toMatchObject({ isError: true, content: [{ type: 'text' }] });
    expect(save).not.toHaveBeenCalled();
  } finally { connection.close(); }
});

it.each(['wait', 'wait_until'])('%s は変化した最初のコマで待機を終え、以後は撮らない', async tool => {
  vi.useFakeTimers();
  try {
    const { driver, ctx, actions } = fixture();
    const frame = vi.fn((n: number) => n ? 255 : 0);
    driver.setFrames(frame);
    const result = actions.perform(ctx, tool, tool === 'wait' ? { duration: 2 } : { timeout: 2 });
    await vi.advanceTimersByTimeAsync(SETTLE.intervalMs);
    expect(await result).toHaveProperty('text');
    await vi.advanceTimersByTimeAsync(2000);
    expect(frame).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it('選択画面の座標を更新し、禁止アプリの画面を返さない', async () => {
  const { driver, ctx, actions } = fixture();
  expect(await actions.perform(ctx, 'screenshot', {})).toMatchObject({ display: 2 });
  expect(ctx.binding).toMatchObject({ shot: { turnId: 'turn', display: 2 } });
  driver.setForeground(FAKE_APPS.terminal);
  await expect(actions.perform(ctx, 'screenshot', {})).rejects.toMatchObject({ reason: 'forbidden' });
});
