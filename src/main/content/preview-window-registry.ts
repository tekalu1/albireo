import type { BrowserWindow } from 'electron';

interface TrustLike {
  register(window: BrowserWindow, data: { kind?: string; [key: string]: unknown }): unknown;
}

const previewWindows = new Set<BrowserWindow>();

export function trackPreviewWindowTrust<T extends TrustLike>(trust: T): T {
  const tracked = {
    ...trust,
    register(window: BrowserWindow, data: { kind?: string; [key: string]: unknown }) {
      const entry = trust.register(window, data);
      if (data?.kind === 'preview') {
        previewWindows.add(window);
        window.once('closed', () => previewWindows.delete(window));
      }
      return entry;
    },
  };
  return tracked as T;
}

export function isPreviewWindow(window: BrowserWindow): boolean {
  return previewWindows.has(window) && !window.isDestroyed();
}

export function nativeWindowId(window: BrowserWindow): number | null {
  try {
    const id = /^window:(\d+):/.exec(window.getMediaSourceId())?.[1];
    return id ? Number(id) : null;
  } catch {
    return null;
  }
}

export function isPreviewNativeWindow(id: number | null | undefined): boolean {
  if (!Number.isFinite(id)) return false;
  for (const window of previewWindows) {
    if (!window.isDestroyed() && nativeWindowId(window) === id) return true;
  }
  return false;
}

export function previewWindowFocused(): boolean {
  for (const window of previewWindows) {
    if (!window.isDestroyed() && window.isFocused()) return true;
  }
  return false;
}
