import { expect, test, vi } from 'vitest';
import { Apps, list } from '../../../src/main/computer/operations';

const target = { hwnd: 5, pid: 7, title: 'A' };
function setup(role = 'Button') {
  const desktop = {
    focus: vi.fn(async () => {}),
    windows: () => [target],
    elements: async () => [{ n: 1, role, name: 'A', actionable: true, fillable: true, rect: { x: 1, y: 2, w: 3, h: 4 } }],
    checkForeground: vi.fn(),
    act: vi.fn(async () => ({})),
    close: vi.fn(),
  };
  const apps = new Apps(desktop);
  const signal = new AbortController().signal;
  const mark = vi.fn();
  apps.windows();
  return { apps, desktop, signal, mark, act: (text?: string) => apps.act(1, 1, signal, mark, text) };
}

test('背面ではクリックも入力も送らない。指定した窓を最大化してから番号を取り直す', async () => {
  const { apps, desktop, signal, mark, act } = setup();
  desktop.checkForeground.mockImplementation(() => { throw new Error('computer.notForeground'); });
  for (const text of [undefined, 'abc']) {
    await apps.elements(1, signal);
    await expect(act(text)).rejects.toThrow('computer.notForeground');
  }
  expect(mark).not.toHaveBeenCalled();
  expect(desktop.act).not.toHaveBeenCalled();
  await apps.elements(1, signal);
  await apps.focus(1, true, signal);
  expect(desktop.focus).toHaveBeenCalledWith(target, true, signal);
  await expect(act()).rejects.toThrow('computer_elements');
});

test('タブの選択後と窓の変更検出後は、窓と要素の両方の番号を失効させる', async () => {
  for (const role of ['TabItem', 'Tab', 'Button']) {
    const { apps, desktop, signal, act } = setup(role);
    await apps.elements(1, signal);
    if (role === 'Button') {
      desktop.act.mockRejectedValueOnce(new Error('computer.windowChanged'));
      await expect(act()).rejects.toThrow(/computer_windows.*computer_elements/);
    } else {
      expect(await act()).toMatch(/computer_windows.*computer_elements/);
    }
    await expect(act()).rejects.toThrow('computer_windows');
    await expect(apps.elements(1, signal)).rejects.toThrow('computer_windows');
    expect(desktop.act).toHaveBeenCalledOnce();
  }
});

test('下端が 0 の窓は上の画面にある。負の座標を保ち、境界では重なりの広い画面を選ぶ', () => {
  const rect = { left: -20, top: -1440, right: 1600, bottom: 0 };
  const apps = new Apps({
    focus: vi.fn(),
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
    focus: vi.fn(),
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
    focus: vi.fn(),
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
  expect(act.mock.calls[2].slice(3, 5)).toEqual(['追加','newLine']);
  expect(await apps.act(1,2,signal,vi.fn())).toBe('ok: verified menu expanded {"name":"Help","items":["About"]}');
  expect(await apps.act(1,2,signal,vi.fn())).toBe('computer.menuUnverified');
});
