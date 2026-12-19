// 設定の最初の画面にあるアップデートの行：状態が変わって中身を描き直したあともボタンが効く
// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { DEFAULT_AGENT } from '../../src/shared/agent';
import type { UpdateState } from '../../src/shared/update';

vi.mock('../../src/renderer/voice/preview', () => ({
  previewVoice: vi.fn(),
  testSpeaker: vi.fn(async () => true),
}));

const updateState = (patch: Partial<UpdateState>): UpdateState => ({
  phase: 'none', current: '0.4.2', version: null, percent: null, error: null,
  enabled: true, mode: 'auto', waiting: false, restarting: false, updated: null, ...patch,
});

async function openSettings(shared = false, accelerator = 'nvidia') {
  vi.resetModules();
  // ダウンロード中から準備できた表示に替わっても［再起動して更新］で update:install を呼ぶ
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
        <section class="st-view" data-view="update" hidden></section>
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
  Element.prototype.scrollIntoView = vi.fn();
  const invoke = vi.fn((channel: string) => {
    if (shared) {
      if (channel === 'settings:get') return Promise.resolve({
        agents: [{ ...DEFAULT_AGENT, secretRef: 'OPENROUTER_API_KEY', baseUrl: 'https://openrouter.ai/api/v1', model: '' }],
        fast: { enabled: true, way: 'openrouter' },
      });
      if (channel === 'secrets:list') return Promise.resolve([{ name: 'OPENROUTER_API_KEY' }]);
      if (channel === 'fast:state') return Promise.resolve({ hasKey: true, download: { state: 'none' } });
      if (channel === 'fast:testKey') return Promise.resolve({ ok: false, error: 'model' });
      if (channel === 'secrets:test') return Promise.resolve({ ok: true, ms: 123 });
    }
    if (channel === 'fast:state') return Promise.resolve({ memoryEnough: true, accelerator, download: { state: 'none' } });
    if (channel === 'settings:get') return Promise.resolve({ agents: [DEFAULT_AGENT] });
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
  await vi.waitFor(() => expect(document.querySelector('[data-uprow] .up-nav')).not.toBeNull());

  return { invoke, listeners };
}

it('更新が完了したら再起動できる', async () => {
  const { invoke, listeners } = await openSettings();
  // 行ぜんぶがアップデートの画面を開くボタン（› 付き）。右の操作は行の上に重ねた別のもの（ボタンの中にボタンを入れない）
  const nav = document.querySelector('[data-uprow] .up-nav')!;
  expect(nav.getAttribute('data-up')).toBe('downloading');
  expect(nav.querySelector(':scope > button[data-go="update"]')).not.toBeNull();
  expect(nav.querySelector('button button')).toBeNull();
  listeners.get('update:state')?.(updateState({ phase: 'ready', version: '0.5.0', percent: 100 }));
  const install = document.querySelector<HTMLButtonElement>('[data-uprow] [data-act="install"]');
  expect(install).not.toBeNull();
  install!.click();
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('update:install', undefined));
  // 右のボタンを押しても画面は開かない
  expect(document.querySelector('[data-view="update"]')?.hasAttribute('hidden')).toBe(true);
});

it('行を押すとアップデートの画面。新しい版の変わることを出し、読めなければ「ページで見る」', async () => {
  const { invoke, listeners } = await openSettings();
  const notes = [
    { version: '0.5.0', date: '2026-12-20', title: { ja: '速くしました', en: 'Faster' }, sections: [{ kind: 'better', items: [{ ja: '会話が速くなりました。', en: 'Faster talk.' }] }] },
  ];
  listeners.get('update:state')?.(updateState({ phase: 'ready', version: '0.5.0', percent: 100, notes }));
  document.querySelector<HTMLButtonElement>('[data-uprow] button[data-go="update"]')!.click();
  const view = document.querySelector('[data-view="update"]')!;
  await vi.waitFor(() => expect(view.hasAttribute('hidden')).toBe(false));
  expect(view.querySelector('.nt-lead')?.textContent).toBe('0.5.0 で変わること');
  expect(view.querySelector('.nt-title')?.textContent).toBe('速くしました');
  expect(view.querySelector('.nt-list li')?.textContent).toBe('会話が速くなりました。');
  // いちばん上は行と同じ状態と操作
  expect(view.querySelector('[data-uprow] .up-row')?.getAttribute('data-up')).toBe('ready');
  expect(view.querySelector('[data-uprow] [data-act="install"]')).not.toBeNull();

  // 読めなかった：理由の 1 文と［ページで見る］（Release のページを開く）
  listeners.get('update:state')?.(updateState({ phase: 'ready', version: '0.5.0', percent: 100, notes: null }));
  await vi.waitFor(() => expect(view.querySelector('[data-act="web"]')).not.toBeNull());
  expect(view.textContent).toContain('変わることを読み込めませんでした。');
  view.querySelector<HTMLButtonElement>('[data-act="web"]')!.click();
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('update:notesPage', undefined));
});

it('既存のエージェントの行を押すと編集欄が開く', async () => {
  await openSettings();
  document.querySelector<HTMLElement>('[data-go="agents"]')!.click();
  await vi.waitFor(() => expect(document.querySelector('[data-tierbody] .st-cand.is-edit')).toBeTruthy());
  document.querySelector<HTMLElement>('[data-tierbody] .st-cand.is-edit')!.click();
  await vi.waitFor(() => expect(document.querySelector('form[data-aform]')).toBeTruthy());
});

it('保存に失敗したらスイッチも選択肢も切り替えない', async () => {
  const { invoke } = await openSettings();
  document.querySelector<HTMLElement>('[data-go="agents"]')!.click();
  const toggle = () => document.querySelector<HTMLElement>('[data-sw="fast"]')!;
  await vi.waitFor(() => expect(toggle()).toBeTruthy());
  invoke.mockRejectedValueOnce(new Error('write'));
  toggle().click();
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('settings:set', expect.objectContaining({ fast: expect.anything() })));
  expect(toggle().getAttribute('aria-checked')).toBe('false');
  expect(document.querySelector('.st-fways')).toBeNull();
  toggle().click();
  await vi.waitFor(() => expect(document.querySelector('.st-fways')).toBeTruthy());
  invoke.mockRejectedValueOnce(new Error('write'));
  document.querySelector<HTMLElement>('[data-ch="fway"][data-v="local"]')!.click();
  await Promise.resolve();
  await Promise.resolve();
  expect(document.querySelector('.st-fdl')).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith('onboarding:startDownload', expect.anything());
});

it('決定モデルだけが使えないときも通常の接続状態を保つ', async () => {
  const { invoke, listeners } = await openSettings(true);
  document.querySelector<HTMLElement>('[data-go="agents"]')!.click();
  await vi.waitFor(() => expect(document.querySelector('[data-dkrow]')).toBeTruthy());
  expect(invoke).toHaveBeenCalledWith('fast:testKey', expect.anything());
  expect(invoke).toHaveBeenCalledWith('secrets:test', expect.anything());
  const agent = () => document.querySelector('[data-tierbody] .st-cand')?.textContent;
  expect(agent()).toContain('つながっています');
  expect(document.querySelector('[data-dkrow]')?.textContent).not.toContain('つながっています');
  listeners.get('fast:openRouterIssue')?.('payment');
  expect(agent()).toContain('つながっています');
});

it('対応する GPU が無いときは手元を選べず、キーの案内を出す', async () => {
  const { invoke } = await openSettings(false, 'cpu');
  document.querySelector<HTMLElement>('[data-go="agents"]')!.click();
  await vi.waitFor(() => expect(document.querySelector('[data-sw="fast"]')).toBeTruthy());
  document.querySelector<HTMLElement>('[data-sw="fast"]')!.click();
  const local = () => document.querySelector<HTMLElement>('[data-ch="fway"][data-v="local"]')!;
  await vi.waitFor(() => expect(local()?.getAttribute('aria-disabled')).toBe('true'));
  expect(local().textContent).toContain('OpenRouter のキー');
  local().click();
  expect(invoke).not.toHaveBeenCalledWith('onboarding:startDownload', expect.anything());
});
