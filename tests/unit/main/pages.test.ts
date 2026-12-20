import { afterEach, expect, it, vi } from 'vitest';
import { loadPageWithRetry } from '../../../src/main/windows/pages';

afterEach(() => {
  vi.useRealTimers();
  delete (process.env as Record<string, string | undefined>)['ELECTRON_RENDERER_URL'];
});

function fakeWin(loadFile: (...args: unknown[]) => Promise<void>, destroyed = () => false) {
  return { loadFile, loadURL: vi.fn(), isDestroyed: destroyed } as never;
}

it('読み込みに失敗したら少し置いてやり直す', async () => {
  vi.useFakeTimers();
  const loadFile = vi.fn().mockRejectedValueOnce(new Error('first')).mockResolvedValueOnce(undefined);
  const loading = loadPageWithRetry(fakeWin(loadFile), 'settings');
  await vi.advanceTimersByTimeAsync(300);
  await expect(loading).resolves.toBeUndefined();
  expect(loadFile).toHaveBeenCalledTimes(2);
});

it('やり直しても読めなければ最後の理由で失敗する', async () => {
  vi.useFakeTimers();
  const loadFile = vi.fn().mockRejectedValue(new Error('broken'));
  const loading = loadPageWithRetry(fakeWin(loadFile), 'settings');
  const failed = expect(loading).rejects.toThrow('broken');
  await vi.advanceTimersByTimeAsync(600);
  await failed;
  expect(loadFile).toHaveBeenCalledTimes(3);
});

it('窓が閉じられたらやり直さない', async () => {
  let destroyed = false;
  const loadFile = vi.fn(async () => { destroyed = true; throw new Error('aborted'); });
  await expect(loadPageWithRetry(fakeWin(loadFile, () => destroyed), 'settings')).resolves.toBeUndefined();
  expect(loadFile).toHaveBeenCalledTimes(1);
});
