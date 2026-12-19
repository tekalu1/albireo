import { expect, test, vi } from 'vitest';
import type { Desktop } from '../../../src/main/computer/platform/types';
import type { Overlay } from '../../../src/main/computer/overlay';

const h = vi.hoisted(() => ({ desktop: null as Desktop | null }));

vi.mock('../../../src/main/computer/platform/win32', () => ({
  get windowsDesktop() { return h.desktop; },
}));

import { elementTools } from '../../../src/main/computer/elements';

test('要素操作で成功した窓をキーの送り先として渡し、前面化・照合・解除を結ぶ', async () => {
  const win = { hwnd: 5, pid: 8, title: 'memo' };
  const keyboardReceiver = vi.fn(async () => null);
  const activateWindow = vi.fn(async () => true);
  h.desktop = {
    windows: () => [win],
    elements: async () => [{ n: 1, role: 'Document', name: 'Memo', actionable: false, fillable: true, rect: { x: 1, y: 2, w: 3, h: 4 } }],
    act: async () => ({ matched: true }),
    keyboardReceiver,
    activateWindow,
    close: vi.fn(),
  };
  const published = vi.fn();
  const tools = elementTools({ appMark: vi.fn() } as unknown as Overlay, () => [], published);
  const signal = new AbortController().signal;
  const byName = (name: string) => tools.tools.find(t => t.name === name)!;
  await byName('computer_windows').run({ title: '窓を見る' }, signal);
  await byName('computer_elements').run({ title: '要素を見る', window: 1 }, signal);
  await expect(byName('computer_type').run({ title: '文字を入れる', window: 1, n: 1, text: 'x' }, signal)).resolves.toBe('ok: verified input matches exactly');
  expect(published).toHaveBeenCalledTimes(1);
  const target = published.mock.calls[0][0];
  expect(target).toMatchObject(win);
  expect(await target.receiver()).toBeNull();
  expect(keyboardReceiver).toHaveBeenCalledWith(win);
  expect(await target.prepare(signal)).toBe(true);
  expect(activateWindow).toHaveBeenCalledWith(win, signal);
  tools.reset();
  expect(published).toHaveBeenLastCalledWith(null);
});

test('実際にキーを受ける窓が既に前面なら、prepare は対象の窓を前面化し直さない', async () => {
  const win = { hwnd: 5, pid: 8, title: 'memo' };
  const dialog = { hwnd: 6, pid: 8, title: '名前を付けて保存' };
  const activateWindow = vi.fn(async () => true);
  h.desktop = {
    windows: () => [win],
    elements: async () => [{ n: 1, role: 'Document', name: 'Memo', actionable: false, fillable: true, rect: { x: 1, y: 2, w: 3, h: 4 } }],
    act: async () => ({ matched: true }),
    keyboardReceiver: vi.fn(async () => dialog),
    activateWindow,
    close: vi.fn(),
  };
  const published = vi.fn();
  const tools = elementTools({ appMark: vi.fn() } as unknown as Overlay, () => [], published);
  const signal = new AbortController().signal;
  const byName = (name: string) => tools.tools.find(t => t.name === name)!;
  await byName('computer_windows').run({ title: '窓を見る' }, signal);
  await byName('computer_elements').run({ title: '要素を見る', window: 1 }, signal);
  await byName('computer_type').run({ title: '文字を入れる', window: 1, n: 1, text: 'x' }, signal);
  const target = published.mock.calls[0][0];
  await expect(target.prepare(signal)).resolves.toBe(true);
  expect(activateWindow).not.toHaveBeenCalled();
  await expect(target.receiver()).resolves.toEqual(dialog);
});
