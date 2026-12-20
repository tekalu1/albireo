// 録音の札とマイクの読み上げ名：実行中に言葉を替えたら今の言葉に合わせ、録音が終わればマイクの名を元へ戻す
// @vitest-environment jsdom
import { beforeAll, expect, it, vi } from 'vitest';
import type { NotesState } from '../../src/shared/notes';

const state = (recording: boolean): NotesState => ({
  recording, paused: false, noteId: recording ? 'n1' : null, title: '確かめ', elapsedMs: 0, at: Date.now(),
  level: 0, system: 'on', split: 'on', summarizing: false, silence: false,
} as unknown as NotesState);

let onState: (s: NotesState) => void;
let startNotesBar: typeof import('../../src/renderer/main/notes-bar').startNotesBar;

beforeAll(async () => {
  window.history.replaceState(null, '', '/main.html?reduce=1');
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  })));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  (window as any).albireo = {
    invoke: vi.fn((channel: string) => channel === 'notes:state' ? new Promise(() => undefined) : Promise.resolve(null)),
    on: vi.fn((channel: string, cb: (payload: NotesState) => void) => { if (channel === 'notes:state') onState = cb; return () => undefined; }),
    platform: 'darwin',
  };
  await import('../../src/renderer/foundation/motion-global');
  await import('../../src/renderer/foundation/i18n.js');
  await import('../../src/renderer/foundation/parts.js');
  const ui = (window as any).Albireo.ui;
  ui.animate = vi.fn(() => ({ finished: Promise.resolve(), cancel() {}, stop() {} }));
  ui.move = vi.fn(async () => undefined);
  ui.show = vi.fn(async () => undefined);
  ui.hide = vi.fn(async () => undefined);
  ui.mount = vi.fn();
  ({ startNotesBar } = await import('../../src/renderer/main/notes-bar'));
});

it('録音中に言葉を替えると、録音の札とマイクの読み上げ名も今の言葉になる', () => {
  const I = (window as any).Albireo.i18n;
  I.setLang('ja');
  const root = document.createElement('div');
  root.innerHTML = '<button data-mic data-i18n-label="btn.mic"></button><div data-recbadge hidden></div>';
  document.body.append(root);
  const mic = root.querySelector('[data-mic]') as HTMLElement;
  const badge = root.querySelector('[data-recbadge]') as HTMLElement;
  const bar = startNotesBar(root, mic);
  onState(state(true));
  expect(badge.getAttribute('aria-label')).toBe('録音中・ノートを開く');
  expect(mic.getAttribute('aria-label')).toBe('議事録の録音中は、声の会話は止まります（文字で話せます）');
  I.setLang('en');
  expect(badge.getAttribute('aria-label')).toBe('Recording — open note');
  expect(mic.getAttribute('aria-label')).toBe('Voice chat is paused while taking notes (you can still type)');
  // 録音が終わると、マイクの読み上げ名はボタンの元の名（今の言葉）へ戻る
  onState(state(false));
  expect(mic.getAttribute('aria-label')).toBe('Mute microphone');
  bar.off();
  root.remove();
});
