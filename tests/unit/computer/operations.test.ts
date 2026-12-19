import { expect, test, vi } from 'vitest';
import { Apps, list } from '../../../src/main/computer/operations';

test.each(['TabItem', 'Tab', 'windowChanged'])('%s の後は同じ窓番号で要素だけを取り直せる', async reason => {
  const signal = new AbortController().signal;
  const act = vi.fn().mockResolvedValue({});
  const win = { hwnd: 5, pid: 9, title: 'A' };
  const element = { n: 1, role: 'Button', name: 'A', actionable: true, fillable: false, rect: { x: 1, y: 2, w: 3, h: 4 } };
  const elements = vi.fn().mockResolvedValueOnce([{ ...element, role: reason === 'windowChanged' ? 'Button' : reason }])
    .mockResolvedValueOnce([{ ...element, n: 2 }]);
  const apps = new Apps({ windows: () => [win], elements, act, close: vi.fn() });
  apps.windows();
  await apps.elements(1, signal);
  const hint = 'computer_elements で番号を取り直してください。';
  if (reason === 'windowChanged') {
    act.mockRejectedValueOnce(new Error('computer.windowChanged'));
    await expect(apps.act(1, 1, signal, vi.fn())).rejects.toThrow('computer.windowChanged: ' + hint);
  } else {
    expect(await apps.act(1, 1, signal, vi.fn())).toBe('ok: ' + hint);
  }
  await expect(apps.act(1, 1, signal, vi.fn())).rejects.toThrow('computer.number: ' + hint);
  expect(act).toHaveBeenCalledOnce();
  await apps.elements(1, signal);
  expect(elements).toHaveBeenLastCalledWith(win, signal);
  expect(await apps.act(1, 2, signal, vi.fn())).toBe('ok');
});

test('下端が 0 の窓は上の画面にある。負の座標を保ち、境界では重なりの広い画面を選ぶ', () => {
  const rect = { left: -20, top: -1440, right: 1600, bottom: 0 };
  const apps = new Apps({
    windows: () => [rect, { ...rect, bottom: 10 }, { ...rect, top: 0, bottom: 200 }]
      .map((r, i) => ({ hwnd: i+1, pid: 9, title: 'memo', rect: r })),
    elements: vi.fn(), act: vi.fn(), close: vi.fn(),
  });
  expect(apps.windows([
    { index: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
    { index: 2, bounds: { x: -200, y: -1440, width: 2560, height: 1440 } },
  ])).toMatchObject([{ rect, display: 2 }, { display: 2 }, { display: 1 }]);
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

test('要素操作を送れた窓は、文字の照合が失敗してもキーの送り先として知らせる', async () => {
  const signal = new AbortController().signal;
  const win = { hwnd: 1, pid: 9, title: 'memo' };
  const acted = vi.fn();
  const act = vi.fn().mockResolvedValueOnce({ matched: false }).mockResolvedValueOnce({ matched: true });
  const apps = new Apps({
    windows: () => [win],
    elements: async () => [{ n: 1, role: 'Document', name: 'Memo', actionable: false, fillable: true, rect: { x: 1, y: 2, w: 3, h: 4 } }],
    act, close: vi.fn(),
  }, acted);
  apps.windows();
  await apps.elements(1, signal);
  expect(await apps.act(1, 1, signal, vi.fn(), '入力')).toBe('computer.inputUnverified');
  expect(acted).toHaveBeenCalledWith(win);
  expect(await apps.act(1, 1, signal, vi.fn(), '入力')).toBe('ok: verified input matches exactly');
  expect(acted).toHaveBeenCalledTimes(2);
});
