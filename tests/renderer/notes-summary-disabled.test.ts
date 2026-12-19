// ノートの窓の要約ボタン：要約を作れない間は非活性で、押しても本体へ頼まない。
// 録音を止めれば押せるようになり、別のノートの要約中はその理由がボタンから分かる。
// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Note, NoteRow, NotesState } from '../../src/shared/notes';
import type { Settings } from '../../src/shared/settings';

function makeNote(): Note {
  const rows: NoteRow[] = [{ id: 'r1', at: 0, end: 3000, source: 'mic', speaker: 'me', text: '会議の発言' }];
  return {
    v: 1, id: 'n1', title: '確かめ', startedAt: 0, durationMs: 60_000, language: 'ja', rows,
    speakers: { me: { label: '', source: 'mic' } }, me: 'me',
  };
}

const baseState = (): NotesState => ({
  recording: false, paused: false, noteId: null, title: '確かめ', elapsedMs: 0, at: Date.now(),
  level: 0, system: 'on', split: 'on', summarizing: null, silence: 0,
});

const baseSettings = (): Settings => ({
  lang: 'ja', theme: 'dark', sound: false,
  character: { look: '', name: '' },
} as unknown as Settings);

const listeners = new Map<string, (payload: unknown) => void>();
let current: Note;
let currentState: NotesState;
let settings: Settings;
const invoke = vi.fn((channel: string, req?: unknown) => {
  if (channel === 'notes:state') return Promise.resolve(currentState);
  if (channel === 'notes:list') return Promise.resolve([]);
  if (channel === 'notes:get') return Promise.resolve(current);
  if (channel === 'notes:summarize') return Promise.resolve({ ok: false, reason: 'failed' });
  if (channel === 'settings:get') return Promise.resolve(settings);
  void req;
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
    platform: 'darwin',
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

async function mount(state: Partial<NotesState> = {}, s = baseSettings()) {
  current = makeNote();
  currentState = { ...baseState(), ...state };
  settings = s;
  document.body.innerHTML = '<div class="note" id="note"></div><p class="sr" id="live" aria-live="polite"></p>';
  listeners.clear(); invoke.mockClear();
  startNotes(document.getElementById('note')!);
  await vi.waitFor(() => expect(document.querySelector('[data-act="summarize"]')).not.toBeNull());
}

const button = () => document.querySelector<HTMLButtonElement>('[data-act="summarize"]')!;
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

describe('要約ボタンの非活性', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  it('このノートを録音している間は非活性で、押しても要約を始めない', async () => {
    await mount({ recording: true, noteId: 'n1' });
    expect(button().getAttribute('aria-disabled')).toBe('true');
    button().click();
    await flush();
    expect(invoke).not.toHaveBeenCalledWith('notes:summarize', { id: 'n1' });
    expect(document.body.textContent).not.toContain('要約を作れませんでした。もう一度どうぞ。');
  });

  it('録音中は、止めると要約を作ることが空の欄に出る', async () => {
    await mount({ recording: true, noteId: 'n1' });
    expect(document.querySelector('[data-sum]')?.textContent).toContain('録音を止めると、要約を作ります。');
  });

  it('別のノートの要約を作っている間は非活性で、理由がボタンから分かる', async () => {
    await mount({ summarizing: 'other-note' });
    expect(button().getAttribute('aria-disabled')).toBe('true');
    expect(button().hasAttribute('data-tip')).toBe(true);
    expect(button().getAttribute('aria-label')).toContain('ほかのノートの要約を作っています。');
    button().click();
    await flush();
    expect(invoke).not.toHaveBeenCalledWith('notes:summarize', { id: 'n1' });
  });

  it('録音を止めると押せるようになり、要約を頼む', async () => {
    await mount({ recording: true, noteId: 'n1' });
    expect(button().getAttribute('aria-disabled')).toBe('true');
    currentState = { ...currentState, recording: false, noteId: null };
    listeners.get('notes:state')!(currentState);
    expect(button().getAttribute('aria-disabled')).not.toBe('true');
    button().click();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('notes:summarize', { id: 'n1' }));
  });
});
