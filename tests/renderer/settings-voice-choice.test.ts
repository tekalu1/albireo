// 設定の「声」：押すたびに選んだ 1 つだけにチェックが付く
// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';

vi.mock('../../src/renderer/voice/preview', () => ({
  previewVoice: vi.fn(() => ({ done: new Promise(() => {}), stop: vi.fn() })),
  testSpeaker: vi.fn(async () => true),
}));

const voiceRows = () => [...document.querySelectorAll<HTMLElement>('.st-choice[data-ch="voice"]')];
const checkOpacity = (row: HTMLElement) => getComputedStyle(row.querySelector<HTMLElement>('.ck')!).opacity;

it('やわらかい・落ち着いた・はきはきを順に押すと、見えるチェックも選んだ 1 つだけになる', async () => {
  window.history.replaceState(null, '', '/settings.html?state=char&reduce=1');
  document.documentElement.dataset.theme = 'dark';
  document.body.dataset.look = 'gold';
  document.head.insertAdjacentHTML('beforeend', '<style>.st-choice .ck { opacity: 1; } .st-choice[aria-checked="false"] .ck { opacity: 0; }</style>');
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
  (window as any).albireo = {
    invoke: vi.fn(() => Promise.resolve(null)),
    on: vi.fn(() => () => {}),
    platform: 'win32',
  };

  await import('../../src/renderer/foundation/motion-global');
  await import('../../src/renderer/foundation/i18n.js');
  await import('../../src/renderer/foundation/parts.js');
  await import('../../src/renderer/foundation/setup/i18n.parts.js');
  await import('../../src/renderer/settings/i18n.settings.js');

  const ui = (window as any).Albireo.ui;
  const settleLast = (el: Element, kf: Record<string, unknown>) => {
    // motion.dev は終わった値をインラインに残す。ここではその大事な性質だけを真似る
    for (const [k, v] of Object.entries(kf)) {
      const last = Array.isArray(v) ? v[v.length - 1] : v;
      if (k === 'opacity') (el as HTMLElement).style.opacity = String(last);
      if (k === 'scale') (el as HTMLElement).style.scale = String(last);
    }
  };
  const handle = () => ({ finished: Promise.resolve(), cancel() {}, stop() {} });
  ui.animate = vi.fn((el: Element, kf: Record<string, unknown>) => { settleLast(el, kf); return handle(); });
  ui.move = vi.fn(async (el: Element, kf: Record<string, unknown>) => { settleLast(el, kf); });
  ui.fade = vi.fn(async () => undefined);
  ui.show = vi.fn(async () => undefined);
  ui.hide = vi.fn(async () => undefined);
  ui.bulge = vi.fn();
  ui.sfx = vi.fn();
  (window as any).Albireo.createCharacter = vi.fn(() => ({
    setLevel: vi.fn(), setState: vi.fn(), setMic: vi.fn(), setLook: vi.fn(), refreshTheme: vi.fn(), destroy: vi.fn(),
  }));

  await import('../../src/renderer/settings/settings.js');
  await vi.waitFor(() => expect(voiceRows()).toHaveLength(3));

  const expectOnly = (v: string) => {
    for (const row of voiceRows()) {
      const on = row.dataset.v === v;
      expect(row.getAttribute('aria-checked')).toBe(String(on));
      expect(checkOpacity(row)).toBe(on ? '1' : '0');
    }
  };
  expectOnly('soft');

  for (const v of ['calm', 'crisp', 'soft']) {
    voiceRows().find((row) => row.dataset.v === v)!.click();
    expectOnly(v);
  }
});
