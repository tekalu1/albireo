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
  const act = vi.fn(async () => ({}));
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

test('入力の照合結果と展開したメニューの項目を返す。入力の不一致を成功扱いしない', async () => {
  const signal = new AbortController().signal;
  const act = vi.fn().mockResolvedValueOnce({matched:true}).mockResolvedValueOnce({matched:false})
    .mockResolvedValueOnce({matched:true,appended:true}).mockResolvedValueOnce({menu:['About']})
    .mockResolvedValueOnce({menu:[]});
  const rect = {x:1,y:2,w:3,h:4};
  const apps = new Apps({
    windows: () => [{hwnd:1, pid:9, title:'memo'}],
    elements: async () => [
      {n:1, role:'Document', name:'Memo', actionable:false, fillable:true, empty:true, rect},
      {n:2, role:'MenuItem', name:'Help', actionable:true, fillable:false, expanded:false, rect},
    ],
    act, close:vi.fn(),
  });
  apps.windows();
  expect(list(await apps.elements(1,signal))[0].empty).toBe(true);
  expect(await apps.act(1,1,signal,vi.fn(),'入力')).toBe('ok: verified input matches exactly');
  expect(await apps.act(1,1,signal,vi.fn(),'入力')).toBe('computer.inputUnverified');
  expect(await apps.act(1,1,signal,vi.fn(),'追加','newLine')).toBe('ok: verified original and appended text match exactly');
  expect(act.mock.calls[2].slice(-2)).toEqual(['追加','newLine']);
  expect(await apps.act(1,2,signal,vi.fn())).toBe('ok: verified menu expanded {"name":"Help","items":["About"]}');
  expect(await apps.act(1,2,signal,vi.fn())).toBe('computer.menuUnverified');
});
