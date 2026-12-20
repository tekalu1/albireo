// ノートの窓の動き（議事録。Issue #12）。形はモック albireo-notetaker-ux の「専用の窓」の写し。
// - 録音は声の隠れ窓が持つ。この窓は見るだけで、閉じても録音は続く（notes:close は窓を隠すだけ）。
// - 中身は本体から届く Note（notes:changed）と状態（notes:state）を描き直す。話している途中の文（notes:partial）は薄く出す。
// - 広め（2 列）と細め（タブ）は窓の幅で切り替わる（@container）。切り替えのボタンは本体に窓の幅を頼む（notes:layout）。
// - 要約と AI の参照では、文字起こしが接続先の AI に送られる。
import type { Note, NoteBrief, NoteRow, NotesState, NoteSummaryItem } from '@shared/notes';
import { Albireo } from '../foundation';
import { liveSettings } from '../foundation/live-settings';
import { readSplit, SPLIT_DEFAULT, SPLIT_KEY, SPLIT_MAX, SPLIT_MIN, splitColumn, splitFromKey, splitFromPointer, splitPercent } from './split';

type Partials = Partial<Record<'mic' | 'system', { text: string; order: number }>>;

/** 経過時間の 1 秒（表示の刻み。待ちではない） */
const SECOND = 1000;
/** 文字起こしで「下へ追う」とみなす、下端からの近さ（行の高さのおおよそ） */
const FOLLOW_SLACK = 48;
/** 一覧の 1 行の、最初の数行の文の長さ */
const PREVIEW_CHARS = 80;
const SPEAKER_COLORS = ['--c-sp-a', '--c-sp-b', '--c-sp-c'];
const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

/** 録った時刻の書き方（1 時間を超えたら h:mm:ss、それまでは m:ss） */
export const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / SECOND)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};

export function startNotes(root: HTMLElement): void {
  const A = Albireo(), ui = A.ui, t = (k: string) => A.i18n.t(k);
  const f = (k: string, o: Record<string, string>) => t(k).replace(/\{(\w+)\}/g, (_, n: string) => o[n] ?? '');
  const bridge = window.albireo;
  const $ = <T extends Element = HTMLElement>(s: string) => root.querySelector(s) as T | null;
  const call = (p: Promise<unknown>) => { p.catch(() => undefined); };

  let note: Note | null = null;
  let state: NotesState | null = null;
  let list: NoteBrief[] = [];
  let query = '';
  let partials: Partials = {};
  let partialSeq = 0;
  let listOpen = false;
  let wide = localStorage.getItem('albireo.notes.wide') !== '0';
  let pinned = false;
  let delArm: string | null = null;
  let meterSet: ((v: number) => void) | null = null;
  let split = readSplit(localStorage.getItem(SPLIT_KEY));

  liveSettings();

  // ---------- 形（1 回だけ描く。中身は節ごとに描き直す） ----------
  root.innerHTML = `
    <header class="bw-head">
      <span class="bw-title"><span class="rec" data-recmark hidden><span data-icon="rec"></span></span><span data-i18n="n.win"></span></span>
      <button class="ui-btn" type="button" data-size="sm" data-act="layout" data-tip data-tip-side="bottom"></button>
      <button class="ui-btn" type="button" data-size="sm" data-act="pin" data-icon="pin" aria-pressed="false" data-tip data-tip-side="bottom"></button>
      <button class="ui-btn" type="button" data-size="sm" data-act="close" data-icon="close" data-i18n-label="n.close" data-tip data-tip-side="bottom"></button>
    </header>
    <div class="n-head">
      <button class="ui-btn" type="button" data-size="sm" data-act="list" data-icon="list" data-i18n-label="n.list" aria-expanded="false" data-tip data-tip-side="bottom"></button>
      <input class="n-title" data-title data-i18n-label="n.title" spellcheck="false" autocomplete="off">
      <span class="n-date" data-date></span>
      <button class="ui-btn" type="button" data-size="sm" data-act="export" data-icon="download" data-i18n-label="n.export" aria-haspopup="menu" data-tip data-tip-side="bottom"></button>
    </div>
    <div class="n-back" data-back hidden><span data-icon="rec"></span><span data-i18n="n.back"></span><button class="nb" type="button" data-act="back" data-press data-press-scale="--press-chip"><span data-icon="back"></span><span data-i18n="n.back.go"></span></button></div>
    <div class="n-rec" data-rec hidden></div>
    <p class="n-split" data-split hidden></p>
    <div data-ban></div>
    <div class="n-spk" data-spk hidden></div>
    <div class="n-tabs" role="tablist">
      <button type="button" role="tab" data-tab="tr" aria-selected="true" data-i18n="n.tab.tr"></button>
      <button type="button" role="tab" data-tab="sum" aria-selected="false" data-i18n="n.tab.sum"></button>
    </div>
    <div class="n-cols">
      <section class="n-pane trw" id="n-tr-pane">
        <div class="n-ph" data-i18n="n.tab.tr"></div>
        <div class="n-scroll" data-tr></div>
        <form class="n-memo" data-memo autocomplete="off"><span data-icon="edit"></span><input data-memo-in data-i18n-ph="n.memo.ph" data-i18n-label="n.memo.ph" enterkeyhint="done"></form>
      </section>
      <div class="n-grip" data-grip role="separator" tabindex="0" aria-orientation="vertical" aria-controls="n-tr-pane" aria-valuemin="${Math.round(SPLIT_MIN * 100)}" aria-valuemax="${Math.round(SPLIT_MAX * 100)}" data-i18n-label="n.split.drag"></div>
      <section class="n-pane sum">
        <div class="n-ph" data-i18n="n.tab.sum"></div>
        <div class="n-scroll" data-sum></div>
        <div class="sm-foot" data-sumfoot></div>
      </section>
    </div>
    <aside class="n-list" data-list hidden aria-labelledby="nl-h">
      <div class="nl-h"><span id="nl-h" data-i18n="n.list.h"></span><button class="ui-btn" type="button" data-size="sm" data-act="list" data-icon="close" data-i18n-label="btn.close"></button></div>
      <label class="nl-q"><span data-icon="search"></span><input data-q data-i18n-ph="n.list.q" data-i18n-label="n.list.q" type="search" autocomplete="off"></label>
      <div class="nl-items" data-items></div>
    </aside>
    <div class="ntoast" data-toast role="status" hidden></div>`;
  ui.mount(root);

  const title = $<HTMLInputElement>('[data-title]')!;
  const tr = $('[data-tr]')!;
  const live = document.getElementById('live');

  // ---------- 話者 ----------
  const speakerName = (key: string) => {
    if (!note) return '';
    if (key === note.me) return note.speakers[key]?.name || t('n.me');
    const sp = note.speakers[key];
    // マイクの 2 人目からは「現地 A」、PC の音は「相手 A」（同じ部屋の人とオンラインの相手を分けて見せる）
    return sp?.name || `${t(sp?.source === 'mic' ? 'n.local' : 'n.them')}${sp?.label ? ` ${sp.label}` : ''}`;
  };
  const speakerColor = (key: string) => {
    if (!note) return 'var(--c-ink-2)';
    if (key === note.me) return 'var(--c-human-hi)';
    const others = Object.keys(note.speakers).filter((k) => k !== note!.me);
    const i = others.indexOf(key);
    return i >= 0 && i < SPEAKER_COLORS.length * 4 ? `var(${SPEAKER_COLORS[i % SPEAKER_COLORS.length]})` : 'var(--c-ink-2)';
  };
  const usedSpeakers = () => {
    if (!note) return [] as Array<[string, number]>;
    const n = new Map<string, number>();
    for (const r of note.rows) if (r.source !== 'memo' && r.speaker) n.set(r.speaker, (n.get(r.speaker) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => (a[0] === note!.me ? -1 : b[0] === note!.me ? 1 : 0));
  };

  // ---------- 状態 ----------
  const isRecordingThis = () => !!(state?.recording && note && state.noteId === note.id);
  const elapsed = () => !state ? 0 : state.paused || !state.recording ? state.elapsedMs : state.elapsedMs + Math.max(0, Date.now() - state.at);

  function renderChrome() {
    const lay = $('[data-act="layout"]')!;
    lay.dataset.icon = wide ? 'doc' : 'columns';
    lay.setAttribute('aria-label', t(wide ? 'n.narrow' : 'n.wide'));
    const pin = $('[data-act="pin"]')!;
    pin.setAttribute('aria-pressed', String(pinned));
    pin.setAttribute('aria-label', t(pinned ? 'n.unpin' : 'n.pin'));
    $('[data-recmark]')!.hidden = !state?.recording;
    ui.mount(root.querySelector('.bw-head')!);
  }

  function renderHead() {
    const has = !!note;
    title.disabled = !has;
    if (document.activeElement !== title) title.value = note?.title || '';
    title.placeholder = t('n.untitled');
    $('[data-date]')!.textContent = note ? new Intl.DateTimeFormat(A.i18n.lang, { month: 'short', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(note.startedAt)) : '';
    $('[data-act="export"]')!.toggleAttribute('hidden', !has);
    $('[data-back]')!.hidden = !(state?.recording && state.noteId && note?.id !== state.noteId);
  }

  function renderRec() {
    const box = $('[data-rec]')!;
    const on = isRecordingThis();
    box.hidden = !on;
    const split = $('[data-split]')!;
    split.hidden = !(on && (state!.split === 'loading' || state!.split === 'failed'));
    if (!split.hidden) split.textContent = t(state!.split === 'loading' ? 'n.split.loading' : 'n.split.failed');
    renderBanner(on);
    if (!on) { meterSet = null; return; }
    const st = state!;
    box.innerHTML = `
      <span class="lbx${st.paused ? ' paused' : ''}" aria-label="${esc(t(st.paused ? 'n.paused' : 'n.rec'))}"><span data-icon="${st.paused ? 'pause' : 'rec'}"></span><span class="tm" data-tm>${clock(elapsed())}</span></span>
      <span class="ui-meter" data-meter aria-hidden="true"></span>
      <span class="acts">
        <button class="ui-btn" type="button" data-size="sm" data-act="${st.paused ? 'resume' : 'pause'}" data-icon="${st.paused ? 'play' : 'pause'}" aria-label="${esc(t(st.paused ? 'n.resume' : 'n.pause'))}" data-tip data-tip-side="bottom"></button>
        <button class="ui-btn" type="button" data-size="sm" data-act="stop" data-icon="stop" aria-label="${esc(t('n.stop'))}" data-tip data-tip-side="bottom"></button>
      </span>`;
    ui.mount(box);
    const set = ui.meter(box.querySelector('[data-meter]')!) as (v: number) => void;
    set(st.paused ? 0 : st.level);
    meterSet = set;
  }

  function renderBanner(on: boolean) {
    const box = $('[data-ban]')!;
    // 無音が続いている知らせ（15 分から 5 分ごと。30 分で自動で止まる）。PC の音の知らせより先に出す
    if (on && state!.silence > 0) {
      box.innerHTML = `<div class="n-ban" role="alert"><span data-icon="alert"></span><b>${esc(f('n.ban.silence', { m: String(state!.silence) }))}</b>
        <p>${esc(t('n.ban.silence.sub'))}</p>
        <div class="acts"><button class="nb stop" type="button" data-act="stop" data-press data-press-scale="--press-chip"><span data-icon="stop"></span><span>${esc(t('n.ban.silence.stop'))}</span></button>
        <button class="nb" type="button" data-act="keep" data-press data-press-scale="--press-chip"><span data-icon="play"></span><span>${esc(t('n.ban.silence.keep'))}</span></button></div></div>`;
      ui.mount(box);
      return;
    }
    // 文字起こしができない（音声モデルを読めない）：録音は続くが何も残らないので、PC の音の知らせより先に出す
    if (on && state!.stt === 'unavailable') {
      box.innerHTML = `<div class="n-ban" role="alert"><span data-icon="alert"></span><b>${esc(t('n.ban.stt'))}</b>
        <p>${esc(t('n.ban.stt.sub'))}</p></div>`;
      ui.mount(box);
      return;
    }
    const sys = state?.system;
    if (!on || (sys !== 'denied' && sys !== 'lost')) { box.innerHTML = ''; return; }
    const denied = sys === 'denied';
    box.innerHTML = `<div class="n-ban" role="status"><span data-icon="alert"></span><b>${esc(t(denied ? 'n.ban.denied' : 'n.ban.lost'))}</b>
      <p>${esc(t(denied ? 'n.ban.denied.sub' : 'n.ban.lost.sub'))}</p>
      <div class="acts">${denied ? `<button class="nb" type="button" data-act="openScr" data-press data-press-scale="--press-chip"><span data-icon="external"></span><span>${esc(t('n.ban.open'))}</span></button>` : ''}
      <button class="nb" type="button" data-act="retrySys" data-press data-press-scale="--press-chip"><span data-icon="replay"></span><span>${esc(t('n.ban.retry'))}</span></button></div></div>`;
    ui.mount(box);
  }

  function renderSpeakers() {
    const box = $('[data-spk]')!;
    const used = usedSpeakers();
    box.hidden = !note || used.length === 0;
    if (box.hidden) { box.innerHTML = ''; return; }
    box.innerHTML = `<span class="lb">${esc(t('n.spk'))}</span>` + used.map(([k, n]) =>
      `<button class="spk" type="button" data-spkkey="${esc(k)}" style="--spc:${speakerColor(k)}" aria-haspopup="menu"><span data-icon="user"></span><span>${esc(speakerName(k))}</span><span class="cnt">${n}</span></button>`).join('');
    ui.mount(box);
  }

  function rowHTML(r: NoteRow, extra = '') {
    if (r.source === 'memo') {
      return `<div class="ln memo${extra}" data-row="${esc(r.id)}"><span class="t">${clock(r.at)}</span><span class="sp" style="--spc:var(--c-human-hi)"><span data-icon="edit"></span>${esc(t('n.memo'))}</span><p>${esc(r.text)}</p></div>`;
    }
    return `<div class="ln${extra}" data-row="${esc(r.id)}"><span class="t">${clock(r.at)}</span><button class="sp" type="button" data-spkkey="${esc(r.speaker)}" style="--spc:${speakerColor(r.speaker)}" aria-haspopup="menu">${esc(speakerName(r.speaker))}</button><p>${esc(r.text)}</p></div>`;
  }

  function renderTranscript() {
    const follow = tr.scrollHeight - tr.scrollTop - tr.clientHeight < FOLLOW_SLACK;
    if (!note) { tr.innerHTML = `<div class="n-empty"><span data-icon="doc"></span><span>${esc(t('n.none'))}</span></div>`; ui.mount(tr); return; }
    const rows = note.rows.map((r) => rowHTML(r)).join('');
    const tail = isRecordingThis() ? (['mic', 'system'] as const)
      .map((source) => partials[source] && { source, ...partials[source]! })
      .filter((p): p is { source: 'mic' | 'system'; text: string; order: number } => !!p)
      .sort((a, b) => a.order - b.order)
      .map((p) => {
        const key = p.source === 'mic' ? note!.me : (Object.keys(note!.speakers).find((k) => note!.speakers[k].source === 'system') ?? '');
        return `<div class="ln partial" data-psrc="${p.source}"><span class="t">${clock(elapsed())}</span><span class="sp" style="--spc:${speakerColor(key)}">${esc(key ? speakerName(key) : t('n.them'))}</span><p>${esc(p.text)}</p></div>`;
      }).join('') : '';
    tr.innerHTML = rows + tail || `<div class="n-empty"><span data-icon="${isRecordingThis() ? 'mic' : 'doc'}"></span><span>${esc(t(isRecordingThis() ? 'n.empty.rec' : 'n.empty.tr'))}</span></div>`;
    ui.mount(tr);
    if (follow) tr.scrollTop = tr.scrollHeight;
  }

  function citeHTML(ids: string[]) {
    if (!note) return '';
    return ids.map((id) => note!.rows.find((r) => r.id === id)).filter((r): r is NoteRow => !!r).slice(0, 3)
      .map((r) => `<button class="ev" type="button" data-cite="${esc(r.id)}" aria-label="${esc(`${t('n.sum.jump')} ${clock(r.at)}`)}"><span data-icon="back"></span>${clock(r.at)}</button>`).join('');
  }

  function renderSummary() {
    const box = $('[data-sum]')!, foot = $('[data-sumfoot]')!;
    if (!note) { box.innerHTML = ''; foot.innerHTML = ''; return; }
    const making = state?.summarizing === note.id;
    const otherMaking = !!state?.summarizing && state.summarizing !== note.id;
    const recording = isRecordingThis();
    const disabled = !making && (recording || otherMaking);
    const reason = recording ? t('n.sum.auto') : otherMaking ? t('n.sum.other') : '';
    const sm = note.summary;
    if (making) {
      box.innerHTML = `<div class="gen"><div class="gen-h"><span data-icon="u-spin"></span><span>${esc(t('n.sum.making'))}</span></div><div class="skel"></div><div class="skel s"></div><div class="skel"></div><div class="skel s"></div></div>`;
    } else if (sm) {
      const sec = (k: 'decisions' | 'todos' | 'topics', items: NoteSummaryItem[]) => items.length
        ? `<div class="sm-sec"><h4>${esc(t(`n.sum.${k}`))}</h4><ul>${items.map((it) => `<li><span class="lx">${esc(it.text)}${citeHTML(it.cites)}</span></li>`).join('')}</ul></div>` : '';
      box.innerHTML = sec('decisions', sm.decisions) + sec('todos', sm.todos) + sec('topics', sm.topics) || `<p class="nl-none">${esc(t('n.sum.none'))}</p>`;
    } else {
      const err = note.summaryError;
      box.innerHTML = err
        ? `<p class="sm-err"><span data-icon="alert"></span><span>${esc(t(`n.sum.err.${err}`))}</span></p>`
        : `<div class="n-empty"><span data-icon="sparkle"></span><span>${esc(t(recording ? 'n.sum.auto' : 'n.sum.none'))}</span></div>`;
    }
    const at = sm && !making ? `<span class="sum-note">${esc(f('n.sum.at', { when: new Intl.DateTimeFormat(A.i18n.lang, { hour: '2-digit', minute: '2-digit' }).format(new Date(sm.at)) }))}</span>` : '';
    const label = t(sm || note.summaryError ? 'n.sum.remake' : 'n.sum.make');
    const reasonAttrs = disabled ? ` aria-label="${esc(`${label}。${reason}`)}" data-tip data-tip-side="top"` : '';
    const btn = making ? '' : `<button class="nb${sm ? ' ghost' : ' pri'}" type="button" data-act="summarize" data-press data-press-scale="--press-chip"${disabled ? ' aria-disabled="true"' : ''}${reasonAttrs}><span data-icon="${sm ? 'replay' : 'sparkle'}"></span><span>${esc(label)}</span></button>`;
    foot.innerHTML = `${at}${btn}`;
    ui.mount(box); ui.mount(foot);
  }

  // ---------- 文字起こしと要約の幅（広めの 2 列だけ。掴みを引くか矢印キーで替え、ダブルクリックか Enter で初めに戻す） ----------
  const grip = $('[data-grip]')!;
  function applySplit(r: number, save = false) {
    split = r;
    root.style.setProperty('--n-tr', splitColumn(r));
    grip.setAttribute('aria-valuenow', String(splitPercent(r)));
    grip.setAttribute('aria-valuetext', `${splitPercent(r)}%`);
    if (save) localStorage.setItem(SPLIT_KEY, String(r));
  }
  applySplit(split);
  let dragging: number | null = null;
  const dragTo = (x: number) => {
    const a = $('.n-pane.trw')!.getBoundingClientRect(), b = $('.n-pane.sum')!.getBoundingClientRect();
    applySplit(splitFromPointer(x, a.left, b.right, b.left - a.right));
  };
  const endDrag = (e: PointerEvent) => {
    if (dragging === null || e.pointerId !== dragging) return;
    dragging = null;
    delete root.dataset.drag;
    localStorage.setItem(SPLIT_KEY, String(split));
  };
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragging = e.pointerId;
    root.dataset.drag = '';
    grip.focus({ preventScroll: true });
  });
  window.addEventListener('pointermove', (e) => { if (dragging !== null && e.pointerId === dragging) dragTo(e.clientX); });
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  grip.addEventListener('dblclick', () => applySplit(SPLIT_DEFAULT, true));
  grip.addEventListener('keydown', (e) => {
    const next = e.key === 'Enter' ? SPLIT_DEFAULT : splitFromKey(split, e.key, e.shiftKey);
    if (next === null) return;
    e.preventDefault();
    applySplit(next, true);
  });

  function renderList() {
    const box = $('[data-items]')!;
    if (!list.length) { box.innerHTML = `<p class="nl-none">${esc(t(query ? 'n.list.miss' : 'n.list.none'))}</p>`; return; }
    const day = new Intl.DateTimeFormat(A.i18n.lang, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    box.innerHTML = list.map((b) => `<div class="nl-row" aria-current="${b.id === note?.id}">
      <button class="nl-it" type="button" data-open="${esc(b.id)}"><span class="nl-t">${esc(b.title || t('n.untitled'))}</span>
        <span class="nl-s">${b.recording ? `<span data-icon="rec"></span>${esc(t('n.list.rec'))} · ` : ''}${esc(day.format(new Date(b.startedAt)))} · ${clock(b.durationMs)}</span>
        ${b.preview ? `<span class="nl-x">${esc(b.preview.slice(0, PREVIEW_CHARS))}</span>` : ''}</button>
      ${b.recording ? '' : `<button class="ui-btn" type="button" data-size="sm" data-del="${esc(b.id)}" data-icon="trash" aria-label="${esc(t(delArm === b.id ? 'n.del.again' : 'n.del'))}" data-tip data-tip-side="left"></button>`}
    </div>`).join('');
    ui.mount(box);
  }

  function renderAll() {
    renderChrome(); renderHead(); renderRec(); renderSpeakers(); renderTranscript(); renderSummary();
    if (listOpen) renderList();
  }

  // ---------- 読み込み ----------
  async function loadList() {
    list = await bridge.invoke('notes:list', query ? { q: query } : {}).catch(() => [] as NoteBrief[]);
    if (listOpen) renderList();
  }
  async function show(id: string | null) {
    closePop();
    if (!id) { note = null; partials = {}; renderAll(); setList(true); return; }
    const got = await bridge.invoke('notes:get', { id }).catch(() => null);
    note = got;
    partials = {};
    renderAll();
    tr.scrollTop = tr.scrollHeight;
    if (note && listOpen) setList(false);
  }

  function setList(open: boolean) {
    listOpen = open;
    const el = $('[data-list]')!;
    root.querySelectorAll('[data-act="list"]').forEach((b) => b.setAttribute('aria-expanded', String(open)));
    if (open) {
      el.hidden = false;
      renderList(); void loadList();
      if (!ui.reduce) void ui.move(el, { x: ['-104%', '0%'] }, 'slide');
      ($('[data-q]') as HTMLInputElement | null)?.focus({ preventScroll: true });
    } else if (!el.hidden) {
      if (ui.reduce) el.hidden = true;
      else void ui.move(el, { x: ['0%', '-104%'] }, 'slide').then(() => { if (!listOpen) el.hidden = true; });
    }
  }

  // ---------- 吹き出し（話者・書き出し） ----------
  let pop: HTMLElement | null = null;
  let popFrom: HTMLElement | null = null;
  /** 話者の吹き出しを開いている話者のキー（書き出しの吹き出しなら null） */
  let popKey: string | null = null;
  function closePop() {
    pop?.remove(); pop = null; popKey = null;
    const back = popFrom; popFrom = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
  }
  /** 吹き出しを、出した元の下に置く（窓からはみ出すときは上・左へ寄せる） */
  function placePop(el: HTMLElement, from: DOMRect) {
    const box = root.getBoundingClientRect();
    const pad = ui.num('--sp-2');
    el.style.top = `${Math.max(pad, Math.min(from.bottom + ui.num('--sp-1'), box.height - el.offsetHeight - pad))}px`;
    el.style.left = `${Math.max(pad, Math.min(from.left, box.width - el.offsetWidth - pad))}px`;
  }
  let popAt: DOMRect | null = null;
  function openPop(from: HTMLElement, html: string) {
    closePop();
    const el = document.createElement('div');
    el.className = 'pop'; el.setAttribute('role', 'menu');
    el.innerHTML = html;
    root.append(el);
    ui.mount(el);
    popAt = from.getBoundingClientRect();
    placePop(el, popAt);
    pop = el; popFrom = from;
    if (!ui.reduce) void ui.move(el, { opacity: [0, 1], scale: [0.96, 1] }, 'pop');
    (el.querySelector('input, button') as HTMLElement | null)?.focus({ preventScroll: true });
  }
  /** まとめる先の選択肢（今のノートで行のある、ほかの話者すべて。自分・現地・相手の別を問わない） */
  function mergeHTML(key: string) {
    const others = usedSpeakers().map(([k]) => k).filter((k) => k !== key);
    if (!others.length) return '';
    return `<div class="sep"></div><div class="ph">${esc(t('n.spk.merge'))}</div>${others.map((k) => `<button class="mi" type="button" role="menuitem" data-merge="${esc(k)}" data-from="${esc(key)}" style="--spc:${speakerColor(k)}"><span data-icon="user"></span>${esc(speakerName(k))}</button>`).join('')}`;
  }
  const toMeHTML = (key: string) => !note || key === note.me ? '' : `<div class="sep"></div><button class="mi" type="button" role="menuitem" data-tome="${esc(key)}"><span data-icon="hand"></span>${esc(t('n.spk.toMe'))}</button>`;
  function speakerPop(from: HTMLElement, key: string) {
    if (!note) return;
    openPop(from, `<div class="ph">${esc(t('n.spk.rename'))}</div>
      <form data-rename="${esc(key)}"><input value="${esc(note.speakers[key]?.name ?? '')}" placeholder="${esc(speakerName(key))}" aria-label="${esc(t('n.spk.rename'))}" maxlength="40"><button class="nb pri" type="submit" data-press data-press-scale="--press-chip">${esc(t('n.spk.save'))}</button></form>
      <div data-merges>${mergeHTML(key)}</div><div data-tome-slot>${toMeHTML(key)}</div>`);
    popKey = key;
  }
  /**
   * 録音中はノートが届くたびに話者が増え・分け直される（最初は自分だけだったマイクの声が、後から「現地 A」「現地 B」に分かれる）。
   * 開いたままの話者の吹き出しの選択肢を今のノートに合わせ直す。開いた話者が消えた（分け直しで別のキーに移った・まとめられた）ら閉じる
   */
  function refreshSpeakerPop() {
    if (!pop || popKey === null || !note) return;
    if (!usedSpeakers().some(([k]) => k === popKey)) { closePop(); return; }
    const merges = pop.querySelector<HTMLElement>('[data-merges]'), tome = pop.querySelector<HTMLElement>('[data-tome-slot]');
    const focusedMerge = (document.activeElement as HTMLElement | null)?.dataset?.merge;
    if (merges) { merges.innerHTML = mergeHTML(popKey); ui.mount(merges); }
    if (tome) { tome.innerHTML = toMeHTML(popKey); ui.mount(tome); }
    if (focusedMerge) pop.querySelector<HTMLElement>(`[data-merge="${CSS.escape(focusedMerge)}"]`)?.focus({ preventScroll: true });
    if (popAt) placePop(pop, popAt);
  }
  function exportPop(from: HTMLElement) {
    openPop(from, `<button class="mi" type="button" role="menuitem" data-md="view"><span data-icon="eye"></span>${esc(t('n.md.view'))}</button>
      <button class="mi" type="button" role="menuitem" data-md="copy"><span data-icon="paste"></span>${esc(t('n.md.copy'))}</button>
      <button class="mi" type="button" role="menuitem" data-md="save"><span data-icon="download"></span>${esc(t('n.md.save'))}</button>`);
  }

  let toastT = 0;
  function toast(text: string) {
    const el = $('[data-toast]')!;
    el.textContent = text; el.hidden = false;
    if (live) live.textContent = text;
    window.clearTimeout(toastT);
    toastT = window.setTimeout(() => { el.hidden = true; }, ui.sec('--dur-orbit') * SECOND);
  }

  async function markdown(kind: string) {
    if (!note) return;
    const id = note.id;
    closePop();
    if (kind === 'save') {
      const r = await bridge.invoke('notes:saveMarkdown', { id }).catch(() => ({ ok: false }));
      if (r.ok) toast(t('n.md.saved'));
      return;
    }
    const md = await bridge.invoke('notes:markdown', { id }).catch(() => '');
    if (kind === 'copy') { await navigator.clipboard.writeText(md).catch(() => undefined); toast(t('n.md.copied')); return; }
    const sheet = document.createElement('div');
    sheet.className = 'n-sheet'; sheet.setAttribute('role', 'dialog');
    sheet.innerHTML = `<div class="sh-h"><span>${esc(t('n.md.view'))}</span><button class="nb" type="button" data-md="copy" data-press data-press-scale="--press-chip"><span data-icon="paste"></span>${esc(t('n.md.copy'))}</button><button class="ui-btn" type="button" data-size="sm" data-sheetclose data-icon="close" data-i18n-label="btn.close"></button></div><pre></pre>`;
    sheet.querySelector('pre')!.textContent = md;
    root.append(sheet);
    ui.mount(sheet);
    (sheet.querySelector('[data-sheetclose]') as HTMLElement).focus();
  }

  function jumpTo(id: string) {
    const row = tr.querySelector(`[data-row="${CSS.escape(id)}"]`) as HTMLElement | null;
    if (!row) return;
    if (!wide || root.clientWidth < ui.num('--sz-cw-w')) setTab('tr');
    row.scrollIntoView({ block: 'center', behavior: ui.reduce ? 'auto' : 'smooth' });
    row.classList.add('hl');
    window.setTimeout(() => row.classList.remove('hl'), ui.sec('--dur-orbit') * SECOND);
  }

  function setTab(tab: 'tr' | 'sum') {
    root.dataset.tab = tab;
    root.querySelectorAll<HTMLElement>('.n-tabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  }

  // ---------- 操作 ----------
  root.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('button, [data-open]');
    if (!el) { if (pop && !(e.target as HTMLElement).closest('.pop')) closePop(); return; }
    // 録音中は話者のチップ・行が描き直されて元の要素が替わるので、同じ話者のチップは話者のキーで見分ける（もう一度押すと閉じる）
    const samePop = !!pop && (el === popFrom || (popKey !== null && el.dataset.spkkey === popKey));
    if (pop && !el.closest('.pop') && !samePop) closePop();
    const act = el.dataset.act;
    if (act === 'close') call(bridge.invoke('notes:close', undefined));
    else if (act === 'pin') call(bridge.invoke('notes:pin', { on: !pinned }).then((v) => { pinned = v; renderChrome(); }));
    else if (act === 'layout') { wide = !wide; localStorage.setItem('albireo.notes.wide', wide ? '1' : '0'); call(bridge.invoke('notes:layout', { wide })); renderChrome(); }
    else if (act === 'list') setList(!listOpen);
    else if (act === 'export') { if (samePop) closePop(); else exportPop(el); }
    else if (act === 'back') { if (state?.noteId) void show(state.noteId); }
    else if (act === 'pause') call(bridge.invoke('notes:pause', undefined).then(onState));
    else if (act === 'resume') call(bridge.invoke('notes:resume', undefined).then(onState));
    else if (act === 'stop') call(bridge.invoke('notes:stop', undefined).then(onState));
    else if (act === 'keep') call(bridge.invoke('notes:keep', undefined).then(onState));
    else if (act === 'openScr') call(bridge.invoke('settings:openMacPerm', { k: 'scr' }));
    // 許可した後・途切れた後は、一時停止 → 再開で録音の入口を開き直す（本体が PC の音をもう一度取りにいく）
    else if (act === 'retrySys') call(bridge.invoke('notes:pause', undefined).then(() => bridge.invoke('notes:resume', undefined)).then(onState));
    else if (act === 'summarize' && note) {
      if (el.getAttribute('aria-disabled') === 'true') return;
      const id = note.id;
      call(bridge.invoke('notes:summarize', { id }).then((r) => { if (!r.ok && note?.id === id) { note = { ...note, summaryError: r.reason }; renderSummary(); } }));
    }
    else if (el.dataset.tab) setTab(el.dataset.tab as 'tr' | 'sum');
    else if (el.dataset.spkkey !== undefined && el.dataset.spkkey) { if (samePop) closePop(); else speakerPop(el, el.dataset.spkkey); }
    else if (el.dataset.merge && note) { const id = note.id, key = el.dataset.from!, into = el.dataset.merge; closePop(); call(bridge.invoke('notes:speaker', { id, op: 'merge', key, into }).then(onNote)); }
    else if (el.dataset.tome && note) { const id = note.id, key = el.dataset.tome; closePop(); call(bridge.invoke('notes:speaker', { id, op: 'me', key }).then(onNote)); }
    else if (el.dataset.md) void markdown(el.dataset.md);
    else if (el.dataset.cite) jumpTo(el.dataset.cite);
    else if (el.hasAttribute('data-sheetclose')) el.closest('.n-sheet')?.remove();
    else if (el.dataset.open) void show(el.dataset.open);
    else if (el.dataset.del) {
      const id = el.dataset.del;
      if (delArm !== id) { delArm = id; renderList(); return; }
      delArm = null;
      call(bridge.invoke('notes:delete', { id }).then(() => { if (note?.id === id) { note = null; renderAll(); } return loadList(); }));
    }
  });
  root.addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    if (form.dataset.rename !== undefined && note) {
      const name = (form.querySelector('input') as HTMLInputElement).value.trim();
      const id = note.id, key = form.dataset.rename;
      closePop();
      call(bridge.invoke('notes:speaker', { id, op: 'rename', key, name }).then(onNote));
    } else if (form.hasAttribute('data-memo') && note) {
      const input = form.querySelector('input') as HTMLInputElement;
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      call(bridge.invoke('notes:memo', { id: note.id, text }).then(onNote));
    }
  });
  title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); title.blur(); } if (e.key === 'Escape') { title.value = note?.title ?? ''; title.blur(); } });
  title.addEventListener('change', () => {
    if (!note) return;
    const v = title.value.trim();
    if (!v || v === note.title) { title.value = note.title; return; }
    call(bridge.invoke('notes:rename', { id: note.id, title: v }).then(onNote));
  });
  let qT = 0;
  $('[data-q]')!.addEventListener('input', (e) => {
    query = (e.target as HTMLInputElement).value.trim();
    window.clearTimeout(qT);
    qT = window.setTimeout(() => void loadList(), ui.sec('--dur-fade') * SECOND);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const sheet = root.querySelector('.n-sheet');
    if (sheet) { sheet.remove(); return; }
    if (pop) { closePop(); return; }
    if (listOpen && note) setList(false);
  });

  // ---------- 本体から ----------
  function onNote(n: Note | null) {
    if (!n || n.id !== note?.id) return;
    note = n;
    renderHead(); renderSpeakers(); renderTranscript(); renderSummary();
    refreshSpeakerPop();
  }
  function onState(s: NotesState) {
    const prev = state;
    state = s;
    const same = prev && prev.recording === s.recording && prev.paused === s.paused && prev.noteId === s.noteId && prev.system === s.system && prev.split === s.split && prev.stt === s.stt && prev.summarizing === s.summarizing && prev.silence === s.silence;
    if (same) { meterSet?.(s.paused ? 0 : s.level); return; }
    if (prev?.recording && !s.recording) { partials = {}; renderTranscript(); }
    renderChrome(); renderHead(); renderRec(); renderSummary();
    if (listOpen) void loadList();
  }
  bridge.on('notes:state', onState);
  bridge.on('notes:changed', ({ id, note: n }) => {
    if (note?.id === id) {
      if (n) onNote(n); else { note = null; renderAll(); }
    }
    void loadList();
  });
  bridge.on('notes:partial', (p) => {
    if (!note || !p || p.id !== note.id) return;
    if (p.text) {
      const current = partials[p.source];
      partials[p.source] = { text: p.text, order: current?.order ?? ++partialSeq };
    } else delete partials[p.source];
    renderTranscript();
  });
  bridge.on('notes:show', ({ id }) => { void show(id); });
  bridge.on('notes:notice', ({ minutes, kept }) => { toast(f(kept ? 'n.silenceStopped' : 'n.silenceStoppedEmpty', { m: String(minutes) })); });

  // 経過時間を刻む（録音中で止めていないときだけ）
  window.setInterval(() => {
    if (!state?.recording || state.paused) return;
    const tm = root.querySelector('[data-tm]');
    if (tm) tm.textContent = clock(elapsed());
  }, SECOND);

  // ---------- 最初 ----------
  const first = new URLSearchParams(location.search).get('id');
  void (async () => {
    state = await bridge.invoke('notes:state', undefined).catch(() => null);
    await loadList();
    await show(first || state?.noteId || list[0]?.id || null);
  })();
}
