// 設定の秘密情報：保存・削除に失敗したら成功を名乗らず、理由を出してやり直せる
// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { DEFAULT_AGENT } from '../../src/shared/agent';

vi.mock('../../src/renderer/voice/preview', () => ({
  previewVoice: vi.fn(),
  testSpeaker: vi.fn(async () => true),
}));

async function openSettings() {
  vi.resetModules();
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
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(window.navigator, 'mediaDevices', {
    configurable: true,
    value: { enumerateDevices: vi.fn(async () => []) },
  });

  Element.prototype.scrollIntoView = vi.fn();
  const invoke = vi.fn((channel: string) => {
    if (channel === 'settings:get') return Promise.resolve({ agents: [DEFAULT_AGENT] });
    if (channel === 'settings:env') return Promise.resolve({ platform: 'win32', gpu: true });
    if (channel === 'settings:macPerms') return Promise.resolve({ acc: true, scr: true, mic: true });
    if (channel === 'secrets:list') return Promise.resolve([{ name: 'MY_TOKEN' }]);
    if (channel === 'secrets:set') return Promise.reject(new Error('safeStorage is not available'));
    if (channel === 'secrets:delete') return Promise.reject(new Error('safeStorage is not available'));
    if (channel === 'fast:state') return Promise.resolve({ memoryEnough: true, accelerator: 'nvidia', download: { state: 'none' } });
    if (channel === 'agent:cli') return Promise.resolve({});
    if (channel === 'agent:usage') return Promise.resolve({});
    if (channel === 'update:state') return Promise.resolve({ phase: 'none', current: '0.1.0', version: null, percent: null, error: null, enabled: true, mode: 'auto', waiting: false, restarting: false, updated: null });
    return Promise.resolve(null);
  });
  (window as any).albireo = {
    invoke,
    on: vi.fn(() => () => {}),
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
  await vi.waitFor(() => expect(document.querySelector('[data-view="root"] [data-go="secret"]')).not.toBeNull());
  document.querySelector<HTMLButtonElement>('[data-view="root"] [data-go="secret"]')!.click();
  await vi.waitFor(() => expect(document.querySelector('[data-view="secret"]')?.hasAttribute('hidden')).toBe(false));
  return { invoke };
}

it('キーを保存できなかったら「足しました」と言わず、理由を出して入れた値を残す', async () => {
  await openSettings();
  const view = document.querySelector('[data-view="secret"]')!;
  view.querySelector<HTMLButtonElement>('[data-act="sopen-key"]')!.click();
  const form = view.querySelector<HTMLFormElement>('form[data-sform="key"]')!;
  expect(form).not.toBeNull();
  const name = form.querySelector<HTMLInputElement>('[data-f="n"]')!;
  const value = form.querySelector<HTMLInputElement>('[data-f="v"]')!;
  name.value = 'new_key';
  value.value = 'secret-value';
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

  await vi.waitFor(() => expect(form.querySelector('.st-err')?.textContent).toContain('保存できませんでした'));
  // 形は開いたまま、値も残っている（やり直せる）
  expect(view.querySelector('form[data-sform="key"]')).toBe(form);
  expect(name.value).toBe('new_key');
  expect(value.value).toBe('secret-value');
  // 一覧に足されていない（成功の読み上げもしない）
  expect(view.querySelectorAll('[data-sg="key"] .st-secrow')).toHaveLength(1);
  expect(document.getElementById('live')!.textContent).not.toContain('足しました');
  await vi.waitFor(() => expect(document.getElementById('live')!.textContent).toContain('保存できませんでした'));
});

it('消せなかったら「消しました」と言わず、行を残して理由を出す', async () => {
  await openSettings();
  const view = document.querySelector('[data-view="secret"]')!;
  view.querySelector<HTMLButtonElement>('[data-act="del1"][data-k="key"][data-i="0"]')!.click();
  const confirm = view.querySelector<HTMLButtonElement>('[data-act="del2"]')!;
  expect(confirm).not.toBeNull();
  confirm.click();

  await vi.waitFor(() => expect(document.getElementById('live')!.textContent).toContain('MY_TOKEN を消せませんでした'));
  expect(view.querySelectorAll('[data-sg="key"] .st-secrow')).toHaveLength(1);
  expect(document.getElementById('live')!.textContent).not.toContain('消しました');
});
