// 録音中は星の上に経過時間を表示。操作はノートの窓に集約する。
import type { NotesState } from '@shared/notes';
import { Albireo } from '../foundation';

/** 経過時間の 1 秒（表示の刻み。待ちではない） */
const SECOND = 1000;
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / SECOND)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};

export function startNotesBar(root: HTMLElement, mic: HTMLElement) {
  const A = Albireo(), ui = A.ui, t = (k: string) => A.i18n.t(k);
  const bridge = window.albireo;
  const call = (p: Promise<unknown>) => { p.catch(() => undefined); };
  const badge = root.querySelector('[data-recbadge]') as HTMLElement;

  A.i18n.add({
    ja: {
      'rec.badge': '録音中・ノートを開く', 'rec.mic': '議事録の録音中は、声の会話は止まります（文字で話せます）',
    },
    en: {
      'rec.badge': 'Recording — open note', 'rec.mic': 'Voice chat is paused while taking notes (you can still type)',
    },
  });

  let state: NotesState | null = null;
  let shape = '';
  let micOver = false; // 録音中にマイクの読み上げ名を上書きした
  const elapsed = () => !state ? 0 : state.paused || !state.recording ? state.elapsedMs : state.elapsedMs + Math.max(0, Date.now() - state.at);

  function render() {
    const on = !!state?.recording;
    // 録音中はマイクのボタンを押せなくする（本体も会話のマイクを止めている）
    mic.setAttribute('aria-disabled', String(on));
    if (on) { mic.setAttribute('aria-label', t('rec.mic')); micOver = true; }
    else if (micOver) { micOver = false; A.i18n.apply(mic.parentElement ?? mic); }
    if (!on) {
      if (shape) void ui.hide(badge, { scale: 0.8 });
      shape = '';
      return;
    }
    const paused = state!.paused;
    const next = paused ? 'p' : 'r';
    if (shape !== next) {
      shape = next;
      badge.innerHTML = `<span data-icon="${paused ? 'pause' : 'rec'}"></span><span class="tm" data-btm>${clock(elapsed())}</span>`;
      badge.dataset.paused = String(paused);
      ui.mount(badge);
      void ui.show(badge, { scale: 0.8 });
    }
    // 言葉を替えたときも読み上げ名を合わせる（中身は作り直さない）
    badge.setAttribute('aria-label', t('rec.badge'));
  }
  badge.addEventListener('click', () => call(bridge.invoke('notes:open', {})));
  // 録音中は、マイクのボタンの押しを先に止める（controller の setMuted に届かせない）
  const blockMic = (e: Event) => { if (state?.recording) { e.stopImmediatePropagation(); e.preventDefault(); } };
  mic.addEventListener('click', blockMic, true);
  // 実行中に言葉を替えたら、札とマイクの読み上げ名も今の言葉にする
  const onLang = () => render();
  addEventListener('albireo:lang', onLang);

  function onState(s: NotesState) { state = s; render(); }
  const off = bridge.on('notes:state', onState);
  call(bridge.invoke('notes:state', undefined).then(onState));
  const tick = window.setInterval(() => {
    if (!state?.recording || state.paused) return;
    const v = clock(elapsed());
    const b = badge.querySelector('[data-btm]');
    if (b) b.textContent = v;
  }, SECOND);

  return { onState, off: () => { off(); removeEventListener('albireo:lang', onLang); clearInterval(tick); mic.removeEventListener('click', blockMic, true); } };
}
