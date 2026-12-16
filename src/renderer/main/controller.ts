// 案 A のメインの画面の動きと状態。持ち主：単位 A。
// 写し元：mockups/main/main.html（状態 7 つ・ON/OFF・マイク・送る/止める・字幕・音）と desk.html（星・吹き出し・開閉・借りる知らせ）。
// 親の決まり（モックより優先）：AI の作業を止めるのは「星・キャラを押す」と、どこでも効く Ctrl+Alt+Esc（登録は C）。
//   Esc 単独で止まるのは、この窓に焦点があるときと、本物のマウスを借りている間だけ。
//   キャラを押したときは、作業中なら止める・そうでなければ ON/OFF。星を押したときは、作業中なら止める・そうでなければ開く。
import type { CharacterState, OperatingWhere } from '@shared/app';
import type { Settings } from '@shared/settings';
import { Albireo, type CharacterHandle } from '../foundation';
import { liveSettings } from '../foundation/live-settings';

type Shine = { color: string; hi: string; gl: number; gp: number; sp: number };
type Caption = { spans: HTMLElement[]; light(i: number): void; all(): void; push(i: number): void };
type Slot = 'send' | 'stop' | null;
type Borrow = 'countdown' | 'borrowing' | 'returned' | 'cancelled';

// 入力の縁の光：待機は無彩色、聞く＝サファイア（人）、考える・操作・話す＝トパーズ（AI）
const SHINE: Partial<Record<CharacterState, Shine>> = {
  on: { color: '--c-ink-4', hi: '--c-ink-2', gl: 0.7, gp: 6, sp: 1 },
  muted: { color: '--c-ink-4', hi: '--c-ink-3', gl: 0.25, gp: 5, sp: 0.6 },
  listening: { color: '--c-human', hi: '--c-human-hi', gl: 1, gp: 8, sp: 1.4 },
  thinking: { color: '--c-ai', hi: '--c-ai-hi', gl: 1, gp: 10, sp: 2.6 },
  operating: { color: '--c-ai', hi: '--c-ai-hi', gl: 1, gp: 8, sp: 1.6 },
  speaking: { color: '--c-ai', hi: '--c-ai-hi', gl: 0.9, gp: 7, sp: 1.2 },
};
const WHERE: Record<Exclude<OperatingWhere, null>, [string, string]> = {
  browser: ['globe', 'where.browser'],
  app: ['calendar', 'where.app'],
  mouse: ['cursor', 'where.mouse'],
};
const BUSY = new Set<CharacterState>(['thinking', 'operating', 'speaking']);
// 状態の変わり目の小さな音（Q-05）。ON/OFF・ミュート・送る・開閉・借りるは、その操作のところで鳴らす
const STATE_SFX: Partial<Record<CharacterState, string>> = { listening: 'listen', thinking: 'tick', operating: 'tick' };
// ポインターの下にあればクリックを受ける部品（ほかは下の窓へ通す）
const HIT = '.b-orb, .panel, .b-toast';

export function startMain(root: HTMLElement): () => void {
  const A = Albireo(), ui = A.ui, t = (k: string) => A.i18n.t(k);
  const $ = <T extends Element = HTMLElement>(s: string) => root.querySelector(s) as T;
  const bridge = window.albireo;
  const call = (p: Promise<unknown>) => { p.catch(() => undefined); };

  A.i18n.add({
    ja: {
      'kbd.stop': 'Ctrl Alt Esc',
      'agent.error.noKey': 'AI のキーがまだありません。設定で入れてください。',
      'agent.error.key': 'AI のキーが通りませんでした。設定で確かめてください。',
      'agent.error.model': '使う AI が選ばれていません。設定で選んでください。',
      'agent.error.net': 'AI につながりませんでした。少し置いてもう一度どうぞ。',
      'agent.error.limit': 'AI の使える量を超えました。少し置いてもう一度どうぞ。',
      'agent.error.tool': '操作の途中でうまくいきませんでした。',
      'agent.error.history': '会話の記録を読めませんでした。',
      'agent.error.image': '画像を読めませんでした。',
      'greet.done': 'よろしくお願いします。用があれば、ここを押すか話しかけてください。',
      'greet.ready': 'お待たせしました。用があれば、ここを押すか話しかけてください。',
    },
    en: {
      'kbd.stop': 'Ctrl Alt Esc',
      'agent.error.noKey': 'No AI key yet. Add one in Settings.',
      'agent.error.key': 'The AI key was rejected. Check it in Settings.',
      'agent.error.model': 'No AI is selected. Pick one in Settings.',
      'agent.error.net': "Couldn't reach the AI. Try again in a moment.",
      'agent.error.limit': 'AI usage limit reached. Try again in a moment.',
      'agent.error.tool': 'Something went wrong during the action.',
      'agent.error.history': "Couldn't read the conversation history.",
      'agent.error.image': "Couldn't read the image.",
      'greet.done': "Nice to meet you. I'll be right here. Click me or just talk.",
      'greet.ready': 'All set. Click me or just talk whenever you need me.',
    },
  });
  ui.mount(root);

  const shell = root, orb = $('[data-orb]'), bubble = $('[data-bubble]'), panel = $('[data-panel]');
  const charEl = $('[data-char]'), comp = $<HTMLFormElement>('[data-comp]'), mic = $('[data-mic]');
  const inp = $<HTMLInputElement>('[data-inp]'), slot = $('[data-slot]'), sendB = $('[data-send]'), stopB = $('[data-stop]');
  const toast = $('[data-toast]'), arc = $('[data-arc]'), t1 = $('[data-t1]'), t2 = $('[data-t2]'), live = $('[data-live]');
  const chs: CharacterHandle[] = [
    A.createCharacter($<HTMLCanvasElement>('[data-cv]'), { state: 'on', pointerTarget: $('.res-a') }),
    A.createCharacter($<HTMLCanvasElement>('[data-cv-p]'), { state: 'on', pointerTarget: panel }),
  ];
  const wv = ui.wave($('[data-wave]'));
  const sh = ui.shine(comp);

  const S = {
    base: 'on' as CharacterState, // 本体が流した状態
    where: null as OperatingWhere,
    view: 'on' as CharacterState, // いま見せている状態
    off: false, muted: false, panel: false, slot: null as Slot,
    borrow: null as Borrow | null, arcAnim: null as { stop(): void } | null,
    cap: null as null | { who: 'ai' | 'human'; text: string; h: Caption; n: number },
    clearT: 0 as ReturnType<typeof setTimeout> | 0, toastT: 0 as ReturnType<typeof setTimeout> | 0,
    busyLabel: false,
  };
  const capEl = () => $(S.panel ? '[data-cap-p]' : '[data-cap]');
  const whereEl = () => $(S.panel ? '[data-where-p]' : '[data-where]');
  const busy = () => BUSY.has(S.view);
  const say = (k: string) => { live.textContent = t(k); };

  // ---------- 吹き出し（星の形のとき、字幕か場所の札があるときだけ） ----------
  function sync() {
    const has = !!capEl().textContent?.trim() || !whereEl().hidden;
    if (S.panel) return;
    if (has && bubble.hidden) ui.show(bubble, { y: ui.num('--sz-rise') });
    else if (!has && !bubble.hidden) ui.hide(bubble, { y: ui.num('--sz-rise') });
  }
  function setWhere(kind: OperatingWhere) {
    if (S.where === kind && (kind === null) === whereEl().hidden) return;
    S.where = kind;
    const w = whereEl();
    if (!kind) { if (!w.hidden) ui.hide(w).then(sync); return; }
    const [ic, lb] = WHERE[kind];
    (w.firstElementChild as HTMLElement).dataset.icon = ic;
    (w.lastElementChild as HTMLElement).dataset.i18n = lb;
    ui.mount(w);
    if (w.hidden) ui.show(w); else ui.bulge(w, 1.06);
    sync();
  }

  // ---------- 字幕 ----------
  function cancelClear() { if (S.clearT) { clearTimeout(S.clearT); S.clearT = 0; } }
  function clearCap() {
    cancelClear(); S.cap = null;
    const c = capEl();
    return c.textContent ? ui.clearCaption(c).then(sync) : Promise.resolve();
  }
  /** 待機に戻ってから少し置いて字幕を消す（モックの idle の前の間：--dur-beat × 2） */
  function clearLater() {
    cancelClear();
    S.clearT = setTimeout(() => { S.clearT = 0; if (!busy() && S.view !== 'listening') void clearCap(); }, ui.sec('--dur-beat') * 2 * 1000);
  }
  function showCap(text: string, who: 'ai' | 'human', all = true) {
    cancelClear();
    const el = capEl(); el.style.opacity = '';
    const h = ui.caption(el, text, { who }) as Caption;
    if (all) h.all();
    S.cap = { who, text, h, n: h.spans.length };
    sync();
    return h;
  }
  /** 聞き取りの途中：前に出した語はそのまま、新しい語だけ 1 つずつ出す */
  function liveCap(text: string) {
    cancelClear();
    const el = capEl(); el.style.opacity = '';
    const prev = S.cap?.who === 'human' && text.startsWith(S.cap.text.slice(0, 1)) ? S.cap.n : 0;
    const h = ui.caption(el, text, { who: 'human', live: true }) as Caption;
    h.spans.forEach((s, i) => {
      if (i < prev) { el.append(s); s.style.setProperty('--on', '1'); } else h.push(i);
    });
    S.cap = { who: 'human', text, h, n: h.spans.length };
    sync();
  }

  // ---------- 送る・止める（send-slot の形が変わる） ----------
  function setSlot(kind: Slot) {
    if (S.slot === kind) return;
    const prev = S.slot; S.slot = kind;
    ui.move(slot, { width: kind ? ui.num('--sz-btn') : 0 }, 'morph');
    const out = prev === 'send' ? sendB : prev === 'stop' ? stopB : null;
    const inn = kind === 'send' ? sendB : kind === 'stop' ? stopB : null;
    if (out) ui.move(out, { opacity: 0, scale: 0.4, rotate: -30 }, 'press', '--dur-fast').then(() => { if (S.slot !== prev) out.hidden = true; });
    if (inn) {
      inn.hidden = false;
      ui.animate(inn, ui.reduce ? { opacity: 0 } : { opacity: 0, scale: 0.4, rotate: 30 }, { duration: 0 });
      ui.move(inn, { opacity: 1, scale: 1, rotate: 0 }, 'pop', '--dur-base');
    }
  }
  const slotForInput = () => setSlot(busy() ? 'stop' : inp.value.trim() ? 'send' : null);

  // ---------- 状態の見た目 ----------
  function viewOf(): CharacterState {
    if (S.off || S.base === 'off') return 'off';
    if (S.base === 'on' || S.base === 'muted') return S.muted ? 'muted' : 'on';
    return S.base;
  }
  /** 作業中は星・キャラの札を「止める（Ctrl Alt Esc）」に替える */
  function setBusyLabels(b: boolean) {
    if (S.busyLabel === b) return;
    S.busyLabel = b;
    if (b) {
      orb.dataset.i18nLabel = 'btn.stop'; orb.dataset.kbd = 'kbd.stop';
      charEl.dataset.i18nLabel = 'btn.stop'; charEl.dataset.kbd = 'kbd.stop';
    } else {
      orb.dataset.i18nLabel = S.panel ? 'orb.close' : 'orb.open'; delete orb.dataset.kbd;
      charEl.dataset.i18nLabel = S.off ? 'char.wake' : 'char.sleep'; delete charEl.dataset.kbd;
    }
    A.i18n.apply(root);
    if (orb.matches(':hover')) ui.showTip(orb, true);
    if (charEl.matches(':hover')) ui.showTip(charEl, true);
  }
  function render() {
    const m = viewOf(), prev = S.view;
    S.view = m;
    if (m === prev) { slotForInput(); return; }
    chs.forEach((c) => c.setState(m));
    if (m === 'off') sh.set({ gl: 0 });
    else { const s = SHINE[m]; if (s) { sh.set(s); sh.speed(s.sp); } }
    slotForInput();
    say('status.' + m);
    inp.dataset.i18nPh = m === 'listening' ? 'composer.ph.listening' : 'composer.ph';
    A.i18n.apply(comp);
    setBusyLabels(BUSY.has(m));
    if (m !== 'listening') { chs.forEach((c) => c.setMic(0)); mic.style.setProperty('--lv', '0'); if (prev === 'listening') wv.set(0); }
    if (m !== 'speaking') { chs.forEach((c) => c.setLevel(0)); if (prev === 'speaking') wv.set(0); }
    if (STATE_SFX[m]) ui.sfx(STATE_SFX[m]);
    else if (m === 'speaking' && prev === 'operating') ui.sfx('done');
    // 作業が終わって待機に戻ったら、少し置いて字幕を消す
    if ((m === 'on' || m === 'muted') && (BUSY.has(prev) || prev === 'listening')) clearLater();
  }

  // ---------- 止める（星・キャラ・止めるボタン・Esc・知らせの ×） ----------
  function stopAll() {
    call(bridge.invoke('agent:stop', undefined));
    call(bridge.invoke('voice:stopSpeaking', undefined));
    call(bridge.invoke('computer:stop', undefined));
    chs.forEach((c) => { c.setLevel(0); c.setMic(0); }); wv.set(0); mic.style.setProperty('--lv', '0');
    endBorrow(true);
    setWhere(null);
    S.base = 'on'; render();
    void clearCap();
    ui.sfx('off');
  }

  // ---------- ON / OFF・マイク ----------
  function setOff(off: boolean, { silent = false } = {}) {
    if (S.off === off) return;
    if (off && busy()) { call(bridge.invoke('agent:stop', undefined)); call(bridge.invoke('voice:stopSpeaking', undefined)); call(bridge.invoke('computer:stop', undefined)); }
    S.off = off;
    call(bridge.invoke('app:setOff', { off }));
    // OFF はマイクも止める。ON に戻すと、ミュートにする前のマイクの状態に戻る（Q-01）
    call(bridge.invoke('voice:setMic', { on: !off && !S.muted }));
    charEl.setAttribute('aria-checked', String(!off));
    charEl.dataset.i18nLabel = off ? 'char.wake' : 'char.sleep';
    A.i18n.apply(panel);
    if (off) {
      S.base = 'on';
      endBorrow(true);
      void clearCap(); setWhere(null);
      ui.hide(comp, { y: ui.num('--sz-drop') });
      if (!silent) ui.sfx('off');
    } else {
      ui.show(comp, { y: ui.num('--sz-drop') });
      if (!silent) ui.sfx('on');
    }
    render();
    if (charEl.matches(':hover')) ui.showTip(charEl, true);
  }
  function setMuted(m: boolean, { silent = false, send = true } = {}) {
    if (S.muted === m) return;
    S.muted = m;
    mic.setAttribute('aria-pressed', String(m));
    mic.dataset.i18nLabel = m ? 'btn.mic.on' : 'btn.mic';
    A.i18n.apply(comp);
    ui.swapIcon(mic, m ? 'mic-off' : 'mic');
    if (!silent) ui.sfx('tick');
    if (send && !S.off) call(bridge.invoke('voice:setMic', { on: !m }));
    if (m && S.base === 'listening') S.base = 'on';
    render();
    if (mic.matches(':hover')) ui.showTip(mic, true);
  }

  // ---------- 星 ⇔ 開いた画面（desk.html の setPanel） ----------
  function reportHome() {
    const el = S.panel ? charEl : orb;
    const r = el.getBoundingClientRect();
    call(bridge.invoke('win:orbRect', { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }));
  }
  async function setPanel(open: boolean, { fromMain = false } = {}) {
    if (S.panel === open) return;
    if (!fromMain) call(bridge.invoke('win:setMainMode', { mode: open ? 'panel' : 'orb' }));
    const fromCap = capEl(), fromWhere = whereEl();
    S.panel = open;
    shell.dataset.mode = open ? 'panel' : 'orb';
    // 字幕と場所の札は、開いた先へ引き継ぐ
    const to = capEl();
    if (S.cap && fromCap.textContent) {
      // 読み上げの途中でも続きを明るくできるよう、字幕を作り直して、明るさだけ写す
      const lit = [...fromCap.querySelectorAll<HTMLElement>('.w')].map((s) => getComputedStyle(s).getPropertyValue('--on'));
      const h = ui.caption(to, S.cap.text, { who: S.cap.who }) as Caption;
      h.spans.forEach((s, i) => s.style.setProperty('--on', lit[i] || '0'));
      S.cap = { ...S.cap, h, n: h.spans.length };
    } else { to.innerHTML = fromCap.innerHTML; to.dataset.who = fromCap.dataset.who || ''; }
    const tw = whereEl(); tw.hidden = fromWhere.hidden; tw.innerHTML = fromWhere.innerHTML; fromWhere.hidden = true;
    fromCap.textContent = '';
    const k = ui.num('--sz-orb') / ui.num('--sz-panel-w');
    if (open) {
      if (!bubble.hidden) ui.hide(bubble);
      panel.hidden = false;
      ui.animate(panel, ui.reduce ? { opacity: 0 } : { opacity: 0, scale: k }, { duration: 0 });
      ui.move(orb, { opacity: 0, scale: 0.6 }, 'press', '--dur-fast').then(() => { if (S.panel) orb.style.visibility = 'hidden'; });
      ui.sfx('emerge');
      await ui.move(panel, { opacity: 1, scale: 1 }, 'sheet', '--dur-base');
      if (!S.panel) return;
      if (!S.off) inp.focus({ preventScroll: true }); else charEl.focus({ preventScroll: true });
    } else {
      ui.sfx('close');
      ui.move(panel, { opacity: 0, scale: k }, 'slide', '--dur-fast').then(() => { if (!S.panel) panel.hidden = true; });
      orb.style.visibility = '';
      await ui.move(orb, { opacity: 1, scale: 1 }, 'pop');
      sync();
    }
    if (!S.busyLabel) orb.dataset.i18nLabel = open ? 'orb.close' : 'orb.open';
    A.i18n.apply(root);
    reportHome();
  }

  // ---------- 本物のマウスを借りる知らせ（computer:borrow） ----------
  function toastText(back: boolean) {
    t1.dataset.i18n = back ? 'toast.back' : 'toast.borrow';
    t2.hidden = back;
    A.i18n.apply(toast);
  }
  function endBorrow(now: boolean) {
    S.borrow = null;
    S.arcAnim?.stop(); S.arcAnim = null;
    if (S.toastT) { clearTimeout(S.toastT); S.toastT = 0; }
    if (now && !toast.hidden) ui.hide(toast, { y: ui.num('--sz-rise') });
  }
  function onBorrow(phase: Borrow, seconds?: number) {
    if (phase === 'countdown') {
      endBorrow(false);
      S.borrow = 'countdown';
      toastText(false);
      ui.animate(arc, { strokeDashoffset: 0 }, { duration: 0 });
      ui.sfx('borrow');
      if (toast.hidden) ui.show(toast, { y: ui.num('--sz-rise') });
      const d = seconds && seconds > 0 ? seconds : ui.sec('--dur-borrow');
      S.arcAnim = ui.animate(arc, { strokeDashoffset: [0, 1] }, { duration: d, ease: 'linear' });
    } else if (phase === 'borrowing') {
      S.borrow = 'borrowing';
      S.arcAnim?.stop(); S.arcAnim = null;
      ui.animate(arc, { strokeDashoffset: 1 }, { duration: 0 });
      if (toast.hidden) { toastText(false); ui.show(toast, { y: ui.num('--sz-rise') }); }
    } else if (phase === 'returned') {
      endBorrow(false);
      toastText(true);
      if (toast.hidden) ui.show(toast, { y: ui.num('--sz-rise') }); else ui.bulge(toast, 1.03);
      S.toastT = setTimeout(() => { S.toastT = 0; ui.hide(toast, { y: ui.num('--sz-rise') }); }, ui.sec('--dur-beat') * 1.2 * 1000);
    } else {
      endBorrow(true);
    }
  }

  // ---------- 触ったとき ----------
  orb.addEventListener('click', () => { if (busy()) stopAll(); else void setPanel(true); });
  charEl.addEventListener('click', () => { if (busy()) stopAll(); else setOff(!S.off); });
  $('[data-min]').addEventListener('click', () => void setPanel(false));
  $('[data-settings]').addEventListener('click', () => { ui.sfx('tick'); call(bridge.invoke('win:open', { page: 'settings' })); });
  mic.addEventListener('click', () => setMuted(!S.muted));
  stopB.addEventListener('click', stopAll);
  $('[data-toast-stop]').addEventListener('click', stopAll);
  inp.addEventListener('input', slotForInput);
  comp.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = inp.value.trim();
    if (!text || busy() || S.off) return;
    inp.value = '';
    ui.sfx('send');
    showCap(text, 'human');
    slotForInput();
    call(bridge.invoke('agent:send', { text, via: 'text' }));
  });
  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'm') { e.preventDefault(); if (!S.off) setMuted(!S.muted); return; }
    if (e.key === 'Escape' && !e.ctrlKey && !e.altKey) {
      // Esc 単独：この窓に焦点があるときだけ（ここに届くのはそのときだけ）。作業中・借りている間は止め、そうでなければ閉じる
      if (busy() || S.borrow) stopAll(); else if (S.panel) void setPanel(false);
    }
  };
  addEventListener('keydown', onKey);

  // 透明な所のクリックは下の窓へ通す（本体の setIgnoreMouseEvents。forward で動きだけは届く）
  let hit = false;
  const setHit = (on: boolean) => { if (on === hit) return; hit = on; call(bridge.invoke('win:hit', { on })); };
  const onMove = (e: MouseEvent) => {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    setHit(!!el?.closest(HIT));
  };
  const onLeave = () => setHit(false);
  addEventListener('mousemove', onMove);
  document.documentElement.addEventListener('mouseleave', onLeave);

  // ---------- 本体からの知らせ ----------
  const offs = [
    bridge.on('app:state', ({ state, where }) => {
      // OFF は画面が持つ（キャラを押す）。本体の off はその写しなので見ない
      if (state === 'off' || S.off) return;
      S.base = state === 'muted' ? 'on' : state;
      setWhere(where ?? null);
      render();
    }),
    bridge.on('voice:level', ({ level }) => {
      chs.forEach((c) => c.setLevel(level));
      if (S.view === 'speaking') wv.set(level, 'ai');
    }),
    bridge.on('voice:mic', ({ level }) => {
      if (S.off || S.muted) return;
      chs.forEach((c) => c.setMic(level));
      mic.style.setProperty('--lv', String(level));
      if (S.view === 'listening' || level > 0) wv.set(level, 'human');
    }),
    bridge.on('voice:transcript', ({ text }) => { if (!S.off && text.trim()) liveCap(text); }),
    bridge.on('voice:speaking', ({ text, wordIndex, done }) => {
      if (S.off) return;
      if (!S.cap || S.cap.who !== 'ai' || S.cap.text !== text) showCap(text, 'ai', false);
      const h = S.cap!.h;
      if (typeof wordIndex === 'number') for (let i = 0; i <= wordIndex; i++) h.light(i);
      if (done) h.all();
    }),
    bridge.on('agent:stream', (ev) => {
      if (S.off) return;
      // 読み上げ（voice:speaking）が字幕を出すときはそちらに任せる。来ないとき（文字だけ）は、終わりに全文を出す
      if (ev.type === 'end' && ev.text && !(S.cap?.who === 'ai' && S.cap.text === ev.text)) { showCap(ev.text, 'ai'); if (!busy()) clearLater(); }
      if (ev.type === 'error') {
        const msg = t(ev.message);
        showCap(msg && msg !== ev.message ? msg : t('agent.error.net'), 'ai');
        if (!busy()) clearLater();
      }
    }),
    bridge.on('computer:borrow', ({ phase, seconds }) => onBorrow(phase, seconds)),
    bridge.on('win:mainMode', ({ mode }) => void setPanel(mode === 'panel', { fromMain: true })),
    // コンテンツの窓が星から出る・星へ戻る（モックの desk.html：出るときは見上げて少し膨らみ、戻るときは受け止めて正面へ）
    bridge.on('win:contentFx', ({ kind, left }) => {
      const home = S.panel ? charEl : orb;
      if (kind === 'emerge') { ui.bulge(home, 1.08); chs.forEach((c) => c.setLook(-0.2, -0.7)); }
      else { ui.bulge(home, 1.12); if (left === 0) chs.forEach((c) => c.setLook(0, 0)); }
    }),
    // オンボーディングの終わり（案 A）：星の横の吹き出しで挨拶を引き継ぐ
    bridge.on('win:greet', ({ again }) => {
      if (S.off) return;
      showCap(t(again ? 'greet.ready' : 'greet.done'), 'ai');
      ui.bulge(S.panel ? charEl : orb, 1.08);
      cancelClear();
      S.clearT = setTimeout(() => { S.clearT = 0; if (!busy() && S.view !== 'listening') void clearCap(); }, ui.sec('--dur-beat') * 6 * 1000);
    }),
  ];

  // ---------- 設定（音・言語・テーマ・見た目の色・名前・大きさ・マイクの既定） ----------
  const offSettings = liveSettings({
    onApply: (s: Settings, first) => {
      if (first) setMuted(!(s.call?.micOnAtStart ?? true), { silent: true });
      const size = s.character?.size || 'm';
      if (document.documentElement.dataset.size !== size) {
        document.documentElement.dataset.size = size;
        requestAnimationFrame(reportHome); // 星の大きさが変わったら、本体へ場所を知らせ直す
      }
    },
    onLook: () => chs.forEach((c) => c.refreshTheme()),
  });

  S.view = '' as CharacterState; // 最初の 1 回は必ず見た目を当てる
  render();
  requestAnimationFrame(reportHome);

  // 試験の入口（smoke.ts が executeJavaScript で呼ぶ）。人の操作の代わりに状態を作って撮る
  (window as unknown as { __albireoMain: unknown }).__albireoMain = {
    S, setOff, setMuted, setPanel, stopAll, onBorrow,
    theme: (t: 'dark' | 'light') => { document.documentElement.dataset.theme = t; },
  };

  // 借りるときの知らせは、星と吹き出しの高いほうの上に出す（吹き出しが 2 行になっても重ねない）
  const ro = new ResizeObserver(() => shell.style.setProperty('--bub-h', `${bubble.offsetHeight}px`));
  ro.observe(bubble);

  return () => {
    ro.disconnect();
    offs.forEach((f) => f());
    removeEventListener('keydown', onKey);
    removeEventListener('mousemove', onMove);
    document.documentElement.removeEventListener('mouseleave', onLeave);
    offSettings();
    chs.forEach((c) => c.destroy());
    cancelClear(); endBorrow(false);
  };
}
