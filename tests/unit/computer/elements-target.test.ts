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
  const isForegroundWindow = vi.fn(async () => false);
  const activateWindow = vi.fn(async () => true);
  h.desktop = {
    windows: () => [win],
    elements: async () => [{ n: 1, role: 'Document', name: 'Memo', actionable: false, fillable: true, rect: { x: 1, y: 2, w: 3, h: 4 } }],
    act: async () => ({ matched: true }),
    isForegroundWindow,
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
  expect(await target.isForeground()).toBe(false);
  expect(isForegroundWindow).toHaveBeenCalledWith(win);
  expect(await target.prepare(signal)).toBe(true);
  expect(activateWindow).toHaveBeenCalledWith(win, signal);
  tools.reset();
  expect(published).toHaveBeenLastCalledWith(null);
});
