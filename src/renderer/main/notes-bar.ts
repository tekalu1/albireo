// 議事録（Issue #12）の録音中の表示：パネルの頭の下の帯と、星の横の小さな印。持ち主：議事録。
// 形はモック albireo-notetaker-ux の「メインのパネル」（.recbar）と「星の印」。
// - 帯：録音中の印・経過時間・音の大きさ・一時停止/再開・止める・ノートを開く
// - 星の印：録音中の印と経過時間。押すとノートの窓を開く（パネルを開いている間は帯があるので出さない）
// - 録音中はマイクを文字起こしに使うので、声の会話は止まる。マイクのボタンは押せなくし、その旨をツールチップに出す
import type { NotesState } from '@shared/notes';
import { Albireo } from '../foundation';

/** 経過時間の 1 秒（表示の刻み。待ちではない） */
const SECOND = 1000;
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / SECOND)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};

export function startNotesBar(root: HTMLElement, mic: HTMLElement): () => void {
  const A = Albireo(), ui = A.ui, t = (k: string) => A.i18n.t(k);
  const bridge = window.albireo;
  const call = (p: Promise<unknown>) => { p.catch(() => undefined); };
  const bar = root.querySelector('[data-recbar]') as HTMLElement;
  const badge = root.querySelector('[data-recbadge]') as HTMLElement;

  A.i18n.add({
    ja: {
      'rec.on': '録音中', 'rec.paused': '一時停止中', 'rec.pause': '一時停止', 'rec.resume': '再開', 'rec.stop': '録音を止める',
      'rec.open': 'ノートを開く', 'rec.badge': '録音中・ノートを開く', 'rec.mic': '議事録の録音中は、声の会話は止まります（文字で話せます）',
    },
    en: {
      'rec.on': 'Recording', 'rec.paused': 'Paused', 'rec.pause': 'Pause', 'rec.resume': 'Resume', 'rec.stop': 'Stop recording',
      'rec.open': 'Open note', 'rec.badge': 'Recording — open note', 'rec.mic': 'Voice chat is paused while taking notes (you can still type)',
    },
  });

  let state: NotesState | null = null;
  let meterSet: ((v: number) => void) | null = null;
  let shape = '';
  const elapsed = () => !state ? 0 : state.paused || !state.recording ? state.elapsedMs : state.elapsedMs + Math.max(0, Date.now() - state.at);

  function render() {
    const on = !!state?.recording;
    bar.hidden = !on;
    badge.hidden = !on;
    // 録音中はマイクのボタンを押せなくする（本体も会話のマイクを止めている）
    mic.setAttribute('aria-disabled', String(on));
    if (on) mic.setAttribute('aria-label', t('rec.mic'));
    else if (mic.getAttribute('aria-label') === t('rec.mic')) A.i18n.apply(mic.parentElement ?? mic);
    if (!on) { shape = ''; meterSet = null; return; }
    const paused = state!.paused;
    const next = paused ? 'p' : 'r';
    if (shape !== next) {
      shape = next;
      bar.innerHTML = `<span class="rlb${paused ? ' paused' : ''}"><span data-icon="${paused ? 'pause' : 'rec'}"></span><span class="hide-sm">${t(paused ? 'rec.paused' : 'rec.on')}</span><span class="tm" data-rtm>${clock(elapsed())}</span></span>
        <span class="ui-meter" data-rmeter aria-hidden="true"></span>
        <span class="sp"></span>
        <button class="ui-btn" type="button" data-size="sm" data-ract="${paused ? 'resume' : 'pause'}" data-icon="${paused ? 'play' : 'pause'}" aria-label="${t(paused ? 'rec.resume' : 'rec.pause')}" data-tip data-tip-side="bottom"></button>
        <button class="ui-btn" type="button" data-size="sm" data-ract="stop" data-icon="stop" aria-label="${t('rec.stop')}" data-tip data-tip-side="bottom"></button>
        <button class="ui-btn" type="button" data-size="sm" data-ract="open" data-icon="doc" aria-label="${t('rec.open')}" data-tip data-tip-side="bottom"></button>`;
      badge.innerHTML = `<span data-icon="${paused ? 'pause' : 'rec'}"></span><span class="tm" data-btm>${clock(elapsed())}</span>`;
      badge.setAttribute('aria-label', t('rec.badge'));
      badge.dataset.paused = String(paused);
      ui.mount(bar); ui.mount(badge);
      meterSet = ui.meter(bar.querySelector('[data-rmeter]')!) as (v: number) => void;
    }
    meterSet?.(paused ? 0 : state!.level);
  }

  bar.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-ract]');
    if (!b) return;
    const a = b.dataset.ract;
    if (a === 'pause') call(bridge.invoke('notes:pause', undefined).then(onState));
    else if (a === 'resume') call(bridge.invoke('notes:resume', undefined).then(onState));
    else if (a === 'stop') call(bridge.invoke('notes:stop', undefined).then(onState));
    else if (a === 'open') call(bridge.invoke('notes:open', {}));
  });
  badge.addEventListener('click', () => call(bridge.invoke('notes:open', {})));
  // 録音中は、マイクのボタンの押しを先に止める（controller の setMuted に届かせない）
  const blockMic = (e: Event) => { if (state?.recording) { e.stopImmediatePropagation(); e.preventDefault(); } };
  mic.addEventListener('click', blockMic, true);

  function onState(s: NotesState) { state = s; render(); }
  const off = bridge.on('notes:state', onState);
  call(bridge.invoke('notes:state', undefined).then(onState));
  const tick = window.setInterval(() => {
    if (!state?.recording || state.paused) return;
    const v = clock(elapsed());
    const a = bar.querySelector('[data-rtm]'), b = badge.querySelector('[data-btm]');
    if (a) a.textContent = v;
    if (b) b.textContent = v;
  }, SECOND);

  return () => { off(); clearInterval(tick); mic.removeEventListener('click', blockMic, true); };
}
