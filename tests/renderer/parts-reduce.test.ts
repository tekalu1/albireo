// 土台の「動きを減らす」：OS の設定（prefers-reduced-motion）を実行中に切り替えても ui.reduce にすぐ効き、
// 画面の設定（ui.reduce の代入）とも OR で合わさる
// @vitest-environment jsdom
import { beforeAll, expect, it, vi } from 'vitest';

const mq = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    matches: false,
    fire(on: boolean) { this.matches = on; for (const fn of listeners) fn(); },
    on(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn); },
  };
});

beforeAll(async () => {
  window.history.replaceState(null, '', '/main.html');
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    get matches() { return mq.matches; },
    media: query,
    addEventListener(_: string, fn: () => void) { mq.on(fn); },
    removeEventListener() {},
  })));
  await import('../../src/renderer/foundation/motion-global');
  await import('../../src/renderer/foundation/parts.js');
});

it('OS の「動きを減らす」を実行中に切り替えると ui.reduce が変わり、albireo:reduce が届く', () => {
  const ui = (window as any).Albireo.ui;
  expect(ui.reduce).toBe(false);
  const seen: boolean[] = [];
  const onReduce = (e: Event) => seen.push((e as CustomEvent).detail);
  window.addEventListener('albireo:reduce', onReduce);
  mq.fire(true);
  expect(ui.reduce).toBe(true);
  mq.fire(false);
  expect(ui.reduce).toBe(false);
  // 画面の設定がオンなら、OS の設定を戻しても動きは減ったまま
  ui.reduce = true;
  expect(ui.reduce).toBe(true);
  mq.fire(true);
  mq.fire(false);
  expect(ui.reduce).toBe(true);
  ui.reduce = false;
  expect(ui.reduce).toBe(false);
  expect(seen).toEqual([true, false, true, false]);
  window.removeEventListener('albireo:reduce', onReduce);
});
