import { afterEach, expect, it, vi } from 'vitest';
import { deferQuit, installQuitWait } from '../../../src/main/quit';

afterEach(() => { vi.useRealTimers(); });

function fakeApp() {
  const listeners = new Map<string, (event: { preventDefault(): void }) => void>();
  const quit = vi.fn();
  const prevent = vi.fn();
  return {
    app: { on: (event: string, fn: (event: { preventDefault(): void }) => void) => { listeners.set(event, fn); }, quit },
    quit,
    prevent,
    fire: (event: string) => listeners.get(event)?.({ preventDefault: prevent }),
  };
}

it('終了のやり直しはマイクロタスクではなく次のタスクで呼ぶ（AppleEvent の処理中に再入させない）', async () => {
  const quit = vi.fn();
  deferQuit(quit);
  await Promise.resolve();
  expect(quit).not.toHaveBeenCalled();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(quit).toHaveBeenCalledTimes(1);
});

it('終了待ちの間の二度目の終了要求でも止め続け、片付けが終わってから一度だけ終わる', async () => {
  vi.useFakeTimers();
  const { app, quit, prevent, fire } = fakeApp();
  let finish!: () => void;
  const cleanup = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
  installQuitWait(app as never, 'before-quit', cleanup, 2500);
  fire('before-quit');
  expect(prevent).toHaveBeenCalledTimes(1);
  expect(cleanup).toHaveBeenCalledTimes(1);
  // 待っている間の二度目の要求（Cmd+Q など）ですり抜けさせない
  fire('before-quit');
  expect(prevent).toHaveBeenCalledTimes(2);
  expect(cleanup).toHaveBeenCalledTimes(1);
  expect(quit).not.toHaveBeenCalled();
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(quit).toHaveBeenCalledTimes(1);
  // 終わった後の要求はそのまま通す（止めない・二度呼ばない）
  fire('before-quit');
  expect(prevent).toHaveBeenCalledTimes(2);
  expect(quit).toHaveBeenCalledTimes(1);
});

it('片付けが終わらなくても上限で打ち切り、終了が永久に止まらない', async () => {
  vi.useFakeTimers();
  const { app, quit, prevent, fire } = fakeApp();
  installQuitWait(app as never, 'will-quit', () => new Promise<void>(() => {}), 2500);
  fire('will-quit');
  expect(prevent).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(2499);
  expect(quit).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await vi.runAllTimersAsync();
  expect(quit).toHaveBeenCalledTimes(1);
});

it('片付けが例外を投げても・何も返さなくても終了する', async () => {
  vi.useFakeTimers();
  const a = fakeApp();
  installQuitWait(a.app as never, 'will-quit', () => { throw new Error('boom'); }, 2500);
  a.fire('will-quit');
  await vi.advanceTimersByTimeAsync(0);
  expect(a.quit).toHaveBeenCalledTimes(1);
  const b = fakeApp();
  installQuitWait(b.app as never, 'will-quit', () => {}, 2500);
  b.fire('will-quit');
  await vi.advanceTimersByTimeAsync(0);
  expect(b.quit).toHaveBeenCalledTimes(1);
});
