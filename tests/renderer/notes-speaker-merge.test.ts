// ノートの窓の話者の吹き出し：自分・現地 A・現地 B・相手 A・相手 B のどれからでも、ほかのどの話者へもまとめられる。
// 録音中にノートが届いて話者が増え・分け直されても、開いたままの吹き出しの選択肢が今の話者に合う
// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Note, NoteRow, NotesState } from '../../src/shared/notes';

const KEYS = ['me', 'la', 'lb', 'a', 'b'] as const;
const NAMES: Record<string, string> = { me: '自分', la: '現地 A', lb: '現地 B', a: '相手 A', b: '相手 B' };
const sourceOf = (k: string): 'mic' | 'system' => (k === 'a' || k === 'b' ? 'system' : 'mic');

function makeNote(keys: readonly string[], rowKeys: string[] = [...keys]): Note {
  const speakers: Note['speakers'] = {};
  for (const k of keys) speakers[k] = { label: k === 'me' ? '' : k.slice(-1).toUpperCase(), source: sourceOf(k) };
  const rows: NoteRow[] = rowKeys.map((k, i) => ({ id: `r${i + 1}`, at: i * 5000, end: i * 5000 + 3000, source: sourceOf(k), speaker: k, text: `${k} の発言` }));
  return { v: 1, id: 'n1', title: '確かめ', startedAt: 0, durationMs: 60_000, language: 'ja', rows, speakers, me: 'me' };
}

const state = (recording: boolean): NotesState => ({
  recording, paused: false, noteId: recording ? 'n1' : null, title: '確かめ', elapsedMs: 0, at: Date.now(),
  level: 0, system: 'on', split: 'on', summarizing: false, silence: false,
} as unknown as NotesState);

const listeners = new Map<string, (payload: unknown) => void>();
let current: Note;
let recording = false;
const invoke = vi.fn((channel: string, req?: unknown) => {
  if (channel === 'notes:state') return Promise.resolve(state(recording));
  if (channel === 'notes:list') return Promise.resolve([]);
  if (channel === 'notes:get') return Promise.resolve(current);
  if (channel === 'notes:speaker') return Promise.resolve(current);
  if (channel === 'settings:get') return Promise.resolve(null);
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

async function mount(note: Note, rec = false) {
  current = note; recording = rec;
  document.body.innerHTML = '<div class="note" id="note"></div><p class="sr" id="live" aria-live="polite"></p>';
  listeners.clear(); invoke.mockClear();
  startNotes(document.getElementById('note')!);
  await vi.waitFor(() => expect(document.querySelectorAll('.n-spk .spk').length).toBeGreaterThan(0));
}
const chip = (key: string) => document.querySelector<HTMLButtonElement>(`.n-spk .spk[data-spkkey="${key}"]`)!;
const choices = () => [...document.querySelectorAll<HTMLButtonElement>('.pop [data-merge]')].map((b) => [b.dataset.merge, b.textContent?.trim()]);

describe('話者をまとめる先の選択肢', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  it('5 人の話者のチップが 自分・現地 A・現地 B・相手 A・相手 B と出る', async () => {
    await mount(makeNote(KEYS));
    expect([...document.querySelectorAll('.n-spk .spk')].map((b) => b.querySelector('span:nth-child(2)')?.textContent)).toEqual(KEYS.map((k) => NAMES[k]));
  });

  for (const key of KEYS) {
    for (const into of KEYS) {
      if (key === into) continue;
      it(`${NAMES[key]} の吹き出しで ${NAMES[into]} を選ぶと、${key} を ${into} へまとめる`, async () => {
        await mount(makeNote(KEYS));
        chip(key).click();
        expect(choices()).toEqual(KEYS.filter((k) => k !== key).map((k) => [k, NAMES[k]]));
        document.querySelector<HTMLButtonElement>(`.pop [data-merge="${into}"]`)!.click();
        await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('notes:speaker', { id: 'n1', op: 'merge', key, into }));
        expect(document.querySelector('.pop')).toBeNull();
      });
    }
  }

  it('録音中に開いたままの吹き出しは、後から分かれた現地 A・現地 B を選択肢に足す', async () => {
    // 分け直しの前：マイクの声はみな自分
    await mount(makeNote(['me', 'a'], ['me', 'me', 'me', 'a']), true);
    chip('me').click();
    expect(choices()).toEqual([['a', '相手 A']]);
    // 分け直しの後：同じ部屋の 2 人が 現地 A・現地 B に分かれた
    const split = makeNote(['me', 'la', 'lb', 'a'], ['me', 'la', 'lb', 'a']);
    current = split;
    listeners.get('notes:changed')!({ id: 'n1', note: split });
    expect(document.querySelector('.pop')).not.toBeNull();
    expect(choices()).toEqual([['la', '現地 A'], ['lb', '現地 B'], ['a', '相手 A']]);
    document.querySelector<HTMLButtonElement>('.pop [data-merge="lb"]')!.click();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('notes:speaker', { id: 'n1', op: 'merge', key: 'me', into: 'lb' }));
  });

  it('開いた話者が分け直しで消えたら吹き出しを閉じる（押しても何も起きない古い選択肢を残さない）', async () => {
    await mount(makeNote(['me', 'la', 'a'], ['me', 'la', 'a']), true);
    chip('la').click();
    expect(document.querySelector('.pop')).not.toBeNull();
    listeners.get('notes:changed')!({ id: 'n1', note: makeNote(['me', 'lb', 'a'], ['me', 'lb', 'a']) });
    expect(document.querySelector('.pop')).toBeNull();
  });

  it('描き直された同じ話者のチップをもう一度押すと吹き出しを閉じる', async () => {
    await mount(makeNote(KEYS), true);
    chip('la').click();
    listeners.get('notes:changed')!({ id: 'n1', note: makeNote(KEYS) });
    chip('la').click();
    expect(document.querySelector('.pop')).toBeNull();
  });
});
