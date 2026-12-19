import { expect, it, vi } from 'vitest';
import { deferQuit } from '../../../src/main/computer/quit';

it('終了のやり直しはマイクロタスクではなく次のタスクで呼ぶ（AppleEvent の処理中に再入させない）', async () => {
  const quit = vi.fn();
  deferQuit(quit);
  await Promise.resolve();
  expect(quit).not.toHaveBeenCalled();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(quit).toHaveBeenCalledTimes(1);
});
