// 設定の最初の画面にあるアップデートの行：状態が変わって中身を描き直したあともボタンが効く
// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import type { UpdateState } from '../../src/shared/update';

vi.mock('../../src/renderer/voice/preview', () => ({
  previewVoice: vi.fn(),
  testSpeaker: vi.fn(async () => true),
}));

const updateState = (patch: Partial<UpdateState>): UpdateState => ({
  phase: 'none', current: '0.4.2', version: null, percent: null, error: null,
  enabled: true, mode: 'auto', waiting: false, restarting: false, updated: null, ...patch,
});

it('ダウンロード中から準備できた表示に替わっても［再起動して更新］で update:install を呼ぶ', async () => {
  window.history.replaceState(null, '', '/settings.html?reduce=1');
  document.documentElement.dataset.theme = 'dark';
  document.body.dataset.look = 'gold';
  document.body.innerHTML = `
    <aside class="st-sheet" id="sheet" role="dialog" aria-labelledby="st-title">
      <header class="st-head">
        <span class="st-back-slot" id="backSlot"><button class="ui-btn" id="back" type="button" tabindex="-1"></button></span>
        <h2 class="st-title" id="st-title"></h2>
        <span id="prefs"></span>
        <button class="ui-btn" id="close" type="button"></button>
      </header>
      <div class="st-views" id="views">
        <section class="st-view" data-view="root"></section>
        <section class="st-view" data-view="call" hidden></section>
        <section class="st-view" data-view="agents" hidden></section>
        <section class="st-view" data-view="perm" hidden></section>
        <section class="st-view" data-view="secret" hidden></section>
        <section class="st-view" data-view="char" hidden></section>
      </div>
    </aside>
    <p class="sr" id="live" aria-live="polite"></p>`;

  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  })));
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  Object.defineProperty(window.navigator, 'mediaDevices', {
    configurable: true,
    value: { enumerateDevices: vi.fn(async () => []) },
  });

  const listeners = new Map<string, (payload: unknown) => void>();
  const invoke = vi.fn((channel: string) => {
    if (channel === 'settings:env') return Promise.resolve({ platform: 'win32', gpu: true });
    if (channel === 'settings:macPerms') return Promise.resolve({ acc: true, scr: true, mic: true });
    if (channel === 'secrets:list') return Promise.resolve([]);
    if (channel === 'agent:cli') return Promise.resolve({});
    if (channel === 'agent:usage') return Promise.resolve({});
    if (channel === 'update:state') return Promise.resolve(updateState({ phase: 'downloading', version: '0.5.0', percent: 42 }));
    return Promise.resolve(null);
  });
  (window as any).albireo = {
    invoke,
    on: vi.fn((channel: string, cb: (payload: unknown) => void) => {
      listeners.set(channel, cb);
      return () => listeners.delete(channel);
    }),
    platform: 'win32',
  };

  await import('../../src/renderer/foundation/motion-global');
  await import('../../src/renderer/foundation/i18n.js');
  await import('../../src/renderer/foundation/parts.js');
  await import('../../src/renderer/foundation/setup/i18n.parts.js');
  await import('../../src/renderer/settings/i18n.settings.js');
  const ui = (window as any).Albireo.ui;
  ui.animate = vi.fn(() => ({ finished: Promise.resolve(), cancel() {}, stop() {} }));
  ui.move = vi.fn(async () => undefined);
  ui.fade = vi.fn(async () => undefined);
  ui.show = vi.fn(async () => undefined);
  ui.hide = vi.fn(async () => undefined);
  ui.bulge = vi.fn();
  ui.sfx = vi.fn();

  await import('../../src/renderer/settings/settings.js');
  await vi.waitFor(() => expect(document.querySelector('[data-uprow] .up-row')).not.toBeNull());

  expect(document.querySelector('[data-uprow] .up-row')?.getAttribute('data-up')).toBe('downloading');
  listeners.get('update:state')?.(updateState({ phase: 'ready', version: '0.5.0', percent: 100 }));
  const install = document.querySelector<HTMLButtonElement>('[data-uprow] [data-act="install"]');
  expect(install).not.toBeNull();
  install!.click();

  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('update:install', undefined));
});
