import type { BrowserWindow } from 'electron';
import { expect, test, vi } from 'vitest';
import {
  isPreviewNativeWindow, isPreviewWindow, previewWindowFocused, trackPreviewWindowTrust,
} from '../../../src/main/content/preview-window-registry';

function fakeWindow(nativeId: number) {
  const listeners = new Map<string, () => void>();
  let destroyed = false;
  const win = {
    getMediaSourceId: () => `window:${nativeId}:0`,
    once: (event: string, fn: () => void) => { listeners.set(event, fn); },
    isDestroyed: () => destroyed,
    isFocused: vi.fn(() => false),
  };
  return {
    win: win as unknown as BrowserWindow,
    focused: win.isFocused,
    close() { destroyed = true; listeners.get('closed')?.(); },
  };
}

const trust = () => trackPreviewWindowTrust({ register: (_window: BrowserWindow, data: { kind?: string }) => ({ kind: data.kind }) });

test('プレビューとして登録した窓だけを覚え、閉じた窓は外す', () => {
  const preview = fakeWindow(501);
  const other = fakeWindow(502);
  const t = trust();
  t.register(preview.win, { kind: 'preview' });
  t.register(other.win, { kind: 'panel' });
  expect(isPreviewWindow(preview.win)).toBe(true);
  expect(isPreviewWindow(other.win)).toBe(false);
  expect(isPreviewNativeWindow(501)).toBe(true);
  expect(isPreviewNativeWindow(502)).toBe(false);
  preview.close();
  expect(isPreviewWindow(preview.win)).toBe(false);
  expect(isPreviewNativeWindow(501)).toBe(false);
});

test('プレビューの窓が焦点を持っているときだけ前面の例外にする', () => {
  const preview = fakeWindow(511);
  trust().register(preview.win, { kind: 'preview' });
  expect(previewWindowFocused()).toBe(false);
  preview.focused.mockReturnValue(true);
  expect(previewWindowFocused()).toBe(true);
  preview.close();
  expect(previewWindowFocused()).toBe(false);
});
