import { expect, test, vi } from 'vitest';
import { Apps, list, Operations } from '../../../src/main/computer/operations';

test('止めたら同じ依頼内では再開しない。次の依頼は動く', async () => {
  const ops = new Operations();
  const ctx = { turnId:'1', signal: new AbortController().signal, setWhere: vi.fn() };
  ops.start('1');
  const action = vi.fn(async () => 'ok');
  const task = ops.run(ctx, s => new Promise(resolve => s.addEventListener('abort', () => resolve('aborted'))));
  expect(await ops.run(ctx, action)).toBe('computer.busy');
  ops.stop();
  expect(await task).toBe('computer.stopped');
  expect(await ops.run(ctx, action)).toBe('computer.stopped');
  expect(action).not.toHaveBeenCalled();
  ops.end('1');
  expect(await ops.run({...ctx,turnId:'2'},action)).toBe('ok');
});

test('要素一覧に座標は含めない。違う窓や入力できない欄は操作しない', async () => {
  const signal = new AbortController().signal;
  const act = vi.fn();
  const apps = new Apps({
    windows: () => [1,2].map(hwnd => ({hwnd, pid:9, title:'memo'})),
    elements: async () => [{ n:1, role:'Button', name:'次', actionable:true, fillable:false, rect:{x:1,y:2,w:3,h:4} }],
    act, close:vi.fn(),
  });
  apps.windows();
  expect(list(await apps.elements(1,signal))[0]).not.toHaveProperty('rect');
  await expect(apps.act(2,1,signal,vi.fn())).rejects.toThrow('computer.number');
  await expect(apps.act(1,1,signal,vi.fn(),'入力')).rejects.toThrow('computer.number');
  expect(act).not.toHaveBeenCalled();
  await apps.act(1,1,signal,vi.fn());
  apps.reset();
  await expect(apps.act(1,1,signal,vi.fn())).rejects.toThrow('computer.window');
  expect(act).toHaveBeenCalledOnce();
});
