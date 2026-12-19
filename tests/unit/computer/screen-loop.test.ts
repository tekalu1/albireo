import { expect, it, vi } from 'vitest';
import { createComputerBridge } from '../../../src/pleiad/core/computer-bridge.mjs';
import { createComputerLock } from '../../../src/pleiad/core/computer-use/lock.mjs';
import { createActions } from '../../../src/pleiad/core/computer-use/actions.mjs';
import { FAKE_APPS, fakeComputerDriver } from '../../../src/pleiad/core/computer-use/driver.mjs';
import { SETTLE } from '../../../src/pleiad/core/computer-use/settle.mjs';
import { BYPASS_MODE, createHarness } from '../../../src/pleiad/tests/lib/computer-harness.mjs';

function fixture(decider = {}) {
  const driver = fakeComputerDriver();
  const actions = createActions({ driver, decider, shots: {}, access: {}, askPermission: vi.fn(), translate: vi.fn() });
  const ctx = { turnId: 'turn', binding: { display: 2 }, t: {}, locale: 'en' };
  return { driver, ctx, actions };
}

it.each([FAKE_APPS.terminal, null])('前面が %j でも自動添付でき、ファイルを残さない', async app => {
  const driver = fakeComputerDriver();
  const save = vi.fn();
  const bridge = createComputerBridge({ driver, lock: createComputerLock(), shots: { save },
    access: { getPrefs: async () => ({ computerUse: { enabled: true } }) },
    askPermission: vi.fn(), translate: vi.fn(), decider: {} });
  const connection = bridge.open({ origin: '', locale: 'en', agent: { label: 'test' },
    delivery: {}, token: undefined, owner: async () => ({ turnId: 'turn', sessionId: 'test', signal: new AbortController().signal }) });
  try {
    driver.setForeground(app);
    expect(await connection.captureScreen()).toMatchObject({ isError: false, content: [{ type: 'text' }, { type: 'image' }] });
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

it('静止中も wait は指定時間まで待ち、短い wait_until は静止判定より先に時間切れになる', async () => {
  vi.useFakeTimers();
  try {
    const { ctx, actions } = fixture();
    const done = vi.fn();
    const duration = SETTLE.firstChangeMs * 2;
    const waiting = actions.perform(ctx, 'wait', { duration: duration / 1000 }).then(done);
    await vi.advanceTimersByTimeAsync(duration - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await waiting;
    expect(done).toHaveBeenCalledOnce();

    const short = actions.perform(ctx, 'wait_until', { timeout: SETTLE.intervalMs / 1000 });
    await vi.advanceTimersByTimeAsync(SETTLE.intervalMs);
    expect(await short).toMatchObject({ wait: { status: 'timeout' } });
  } finally { vi.useRealTimers(); }
});

it.each([true, false])('条件付きの待機は画面が止まってから判定する（キーあり %s）', async enabled => {
  vi.useFakeTimers();
  try {
    const ask = vi.fn(async () => ({ ok: true, p: 1 }));
    const { driver, ctx, actions } = fixture({ key: async () => enabled ? 'test' : null, ask });
    driver.setFrames((n: number) => n ? 255 : 0);
    const result = actions.perform(ctx, 'wait_until', { until: 'Ready?', timeout: 2 });
    await vi.advanceTimersByTimeAsync(SETTLE.intervalMs);
    expect(ask).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(SETTLE.stillMs);
    expect(await result).toMatchObject({ wait: enabled
      ? { status: 'success', answer: 'yes', checks: 1 }
      : { status: 'unverified', reason: 'no_key', checks: 0 } });
    expect(ask).toHaveBeenCalledTimes(enabled ? 1 : 0);
  } finally { vi.useRealTimers(); }
});

it.each([FAKE_APPS.terminal, null])('前面が %j でも手動撮影でき、選択画面の座標を更新する', async app => {
  const { driver, ctx, actions } = fixture();
  driver.setForeground(app);
  expect(await actions.perform(ctx, 'screenshot', {})).toMatchObject({ display: 2, image: { jpeg: expect.anything() } });
  expect(ctx.binding).toMatchObject({ shot: { turnId: 'turn', display: 2 } });
});

it('前面が変わっても自動添付で新しいアプリを確認した後はキー入力できる', async () => {
  const h = await createHarness();
  try {
    const client = h.connect({ sessionId: 'test', mode: BYPASS_MODE });
    await client.call('screenshot');
    h.driver.setForeground(FAKE_APPS.calc);
    const key = () => client.call('key', { text: 'a' });
    expect(client.read(await key())?.computer?.reason).toBe('foreground_changed');
    expect(h.inputs()).toHaveLength(0);
    expect(await client.binding.captureScreen()).toMatchObject({ isError: false });
    expect(await key()).toMatchObject({ isError: false });
    expect(h.inputs()).toMatchObject([{ type: 'key' }]);
  } finally { await h.close(); }
});
