// ノートの窓の話している途中の文：マイクと PC の音を出どころごとに持ち、片方が終わってももう片方を消さない
// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Note, NotesState } from '../../src/shared/notes';

const note: Note = {
  v: 1, id: 'n1', title: '確かめ', startedAt: 0, durationMs: 60_000, language: 'ja',
  rows: [{ id: 'r1', at: 0, end: 1000, source: 'mic', speaker: 'me', text: '確定した文' }], speakers: { me: { label: '', source: 'mic' }, a: { label: 'A', source: 'system' } }, me: 'me',
};
const state = (recording = true): NotesState => ({
  recording, paused: false, noteId: recording ? 'n1' : null, title: '確かめ', elapsedMs: 0, at: Date.now(),
  level: 0, system: 'on', split: 'on', summarizing: false, silence: false,
} as unknown as NotesState);

const listeners = new Map<string, (payload: unknown) => void>();
let currentState = state();
const invoke = vi.fn((channel: string) => {
  if (channel === 'notes:state') return Promise.resolve(currentState);
  if (channel === 'notes:list') return Promise.resolve([]);
  if (channel === 'notes:get') return Promise.resolve(note);
  if (channel === 'settings:get') return Promise.resolve(null);
  return Promise.resolve(null);
});
let startNotes: (root: HTMLElement) => void;

beforeAll(async () => {
  window.history.replaceState(null, '', '/notes.html?reduce=1&id=n1');
  document.documentElement.dataset.theme = 'dark';
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  })));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  (window as any).albireo = {
    invoke,
    on: vi.fn((channel: string, cb: (payload: unknown) => void) => { listeners.set(channel, cb); return () => listeners.delete(channel); }),
    platform: 'win32',
  };
  await import('../../src/renderer/foundation/motion-global');
  await import('../../src/renderer/foundation/i18n.js');
  await import('../../src/renderer/foundation/parts.js');
  await import('../../src/renderer/foundation/setup/i18n.parts.js');
  await import('../../src/renderer/notes/i18n.notes');
  const ui = (window as any).Albireo.ui;
  ui.animate = vi.fn(() => ({ finished: Promise.resolve(), cancel() {}, stop() {} }));
  ui.move = vi.fn(async () => undefined);
  ui.show = vi.fn(async () => undefined);
  ui.hide = vi.fn(async () => undefined);
  ({ startNotes } = await import('../../src/renderer/notes/notes'));
});

async function mount() {
  currentState = state();
  document.body.innerHTML = '<div class="note" id="note"></div><p class="sr" id="live" aria-live="polite"></p>';
  listeners.clear(); invoke.mockClear();
  startNotes(document.getElementById('note')!);
  await vi.waitFor(() => expect(document.querySelector('.ln')).not.toBeNull());
}
const fire = (source: 'mic' | 'system', text: string | null) => listeners.get('notes:partial')!({ id: 'n1', source, text });
const partials = () => [...document.querySelectorAll('.ln.partial')].map((el) => [(el as HTMLElement).dataset.psrc, el.querySelector('p')?.textContent]);

describe('話している途中の文', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  it('マイクと PC の音の途中の文を 2 行並べ、更新しても並びは跳ねない', async () => {
    await mount();
    fire('mic', 'マイクの途中');
    fire('system', 'PC の音の途中');
    expect(partials()).toEqual([['mic', 'マイクの途中'], ['system', 'PC の音の途中']]);
    fire('mic', 'マイクの途中の続き');
    expect(partials()).toEqual([['mic', 'マイクの途中の続き'], ['system', 'PC の音の途中']]);
  });

  it('片方の終わりの知らせでは、その出どころだけ消える', async () => {
    await mount();
    fire('mic', 'マイクの途中');
    fire('system', 'PC の音の途中');
    fire('mic', null);
    expect(partials()).toEqual([['system', 'PC の音の途中']]);
    fire('system', null);
    expect(partials()).toEqual([]);
  });

  it('録音を止めたら両方消える', async () => {
    await mount();
    fire('mic', 'マイクの途中');
    fire('system', 'PC の音の途中');
    currentState = state(false);
    listeners.get('notes:state')!(currentState);
    expect(partials()).toEqual([]);
  });
});
