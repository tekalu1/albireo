// 案 A のメインの画面の動きと状態。持ち主：単位 A。
// 写し元：mockups/main/main.html（状態 7 つ・ON/OFF・マイク・送る/止める・字幕・音）と desk.html（星・吹き出し・開閉・借りる知らせ）。
// 親の決まり（モックより優先）：AI の作業を止めるのは「星・キャラを押す」と、どこでも効く Ctrl+Alt+Esc（登録は C）。
//   Esc 単独で止まるのは、この窓に焦点があるときと、本物のマウスを借りている間だけ。
//   キャラを押したときは、作業中なら止める・そうでなければ ON/OFF。星を押したときは、作業中なら止める・そうでなければ開く。
import type { CharacterState, OperatingWhere } from '@shared/app';
import type { Settings } from '@shared/settings';
import type { UpdateState } from '@shared/update';
import { Albireo, type CharacterHandle } from '../foundation';
import { liveSettings } from '../foundation/live-settings';
import { hasPreviewNotes } from '../pleiad-adapter/MainNotes';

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
  app: ['window', 'where.app'],
  mouse: ['cursor', 'where.mouse'],
};
const BUSY = new Set<CharacterState>(['thinking', 'operating', 'speaking']);
// 状態の変わり目の小さな音（Q-05）。ON/OFF・ミュート・送る・開閉・借りるは、その操作のところで鳴らす
const STATE_SFX: Partial<Record<CharacterState, string>> = { listening: 'listen', thinking: 'tick', operating: 'tick' };
// ポインターの下にあればクリックを受ける部品（ほかは下の窓へ通す）
const HIT = '.b-orb, .bubble, .panel, .b-toast';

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
      'agent.error.billing': 'Fireworks のアカウントが停止中です。利用上限と支払い状況を Fireworks の Billing で確認してください。',
      'agent.error.payment': 'Fireworks のプランが利用できません。Fireworks の Billing で支払い状況を確認してください。',
      'agent.error.plan': '今の Fireworks のプランではこのモデルを使えません。Billing でプランを確認してください。',
      'agent.error.net': 'AI につながりませんでした。少し置いてもう一度どうぞ。',
      'agent.error.limit': '利用上限に達しました。しばらくするとまた使えます。ほかに使えるエージェントがあれば自動で切り替えます。',
      'agent.error.tool': '操作の途中でうまくいきませんでした。',
      'agent.error.history': '会話の記録を読めませんでした。',
      'agent.error.image': '画像を処理できませんでした。別の画像でお試しください。',
      'btn.send.over': '今の作業を止めて送る',
      'greet.done': 'よろしくお願いします。用があれば、ここを押すか話しかけてください。',
      'greet.ready': 'お待たせしました。用があれば、ここを押すか話しかけてください。',
    },
    en: {
      'kbd.stop': 'Ctrl Alt Esc',
      'agent.error.noKey': 'No AI key yet. Add one in Settings.',
      'agent.error.key': 'The AI key was rejected. Check it in Settings.',
      'agent.error.model': 'No AI is selected. Pick one in Settings.',
      'agent.error.billing': 'Your Fireworks account is suspended. Check your usage limits and payments in Fireworks Billing.',
      'agent.error.payment': 'Your Fireworks plan is inactive. Check your payment status in Fireworks Billing.',
      'agent.error.plan': 'Your Fireworks plan does not include this model. Check your plan in Fireworks Billing.',
      'agent.error.net': "Couldn't reach the AI. Try again in a moment.",
      'agent.error.limit': 'Usage limit reached. It will reset after a while. If another agent is available, we’ll switch automatically.',
      'agent.error.tool': 'Something went wrong during the action.',
      'agent.error.history': "Couldn't read the conversation history.",
      'agent.error.image': "Couldn't process the image. Try a different image.",
      'btn.send.over': 'Stop the current task and send',
      'greet.done': "Nice to meet you. I'll be right here. Click me or just talk.",
      'greet.ready': 'All set. Click me or just talk whenever you need me.',
    },
  });
  ui.mount(root);

  const shell = root, orb = $('[data-orb]'), bubble = $('[data-bubble]'), panel = $('[data-panel]');
  const log = $('[data-log]'), reqEl = $('[data-req-p]');
  const charEl = $('[data-char]'), comp = $<HTMLFormElement>('[data-comp]'), mic = $('[data-mic]');
  const inp = $<HTMLInputElement>('[data-inp]'), slot = $('[data-slot]'), sendB = $('[data-send]'), stopB = $('[data-stop]');
  const toast = $('[data-toast]'), arc = $('[data-arc]'), t1 = $('[data-t1]'), t2 = $('[data-t2]'), live = $('[data-live]');
  const chs: CharacterHandle[] = [
    A.createCharacter($<HTMLCanvasElement>('[data-cv]'), { state: 'on', pointerTarget: $('.res-a') }),
    A.createCharacter($<HTMLCanvasElement>('[data-cv-p]'), { state: 'on', pointerTarget: panel }),
  ];
  const wv = ui.wave($('[data-wave]'));
  const sh = ui.shine(comp);
  // 返事の欄（パネル）と吹き出しの字幕：細い棒と、続きがあるときだけ下端をフェード
  const scrolls = [ui.scrollArea(log), ui.scrollArea($('[data-cap]'))];

  const S = {
    base: 'on' as CharacterState, // 本体が流した状態
    where: null as OperatingWhere,
    view: 'on' as CharacterState, // いま見せている状態
    off: false, muted: false, panel: false, slot: null as Slot,
    borrow: null as Borrow | null, arcAnim: null as { stop(): void } | null,
    cap: null as null | { who: 'ai' | 'human'; text: string; h: Caption; n: number },
    clearT: 0 as ReturnType<typeof setTimeout> | 0, toastT: 0 as ReturnType<typeof setTimeout> | 0,
    busyLabel: false,
    sending: 0, // 送った頼みを本体が受け取るまで（その間に来る前の頼みの終わり・読み上げの止まりは字幕に出さない）
    holdT: 0 as ReturnType<typeof setTimeout> | 0, // 考える・操作する → 待機 の間を 1 拍待つ（すぐ話し始めるなら待機を挟まない）
    restarting: false, // 更新で再起動に入った（キャラを休ませる）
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
  // 直前の 1 往復（人の頼みと AI の返事の全文）。パネルでは次の頼みまで残し、星だけのときは読む時間の後に消す
  const last = { req: '', reply: '' };
  const LONG = 80; // これより長い返事は、パネルの欄で左寄せにして読みやすくする
  function setReq(text: string) {
    reqEl.textContent = text; reqEl.hidden = !text;
    if (text.length + last.reply.length > LONG) log.dataset.long = ''; else delete log.dataset.long;
  }
  function cancelClear() { if (S.clearT) { clearTimeout(S.clearT); S.clearT = 0; } }
  function clearCap() {
    cancelClear(); S.cap = null;
    setReq('');
    const c = capEl();
    return c.textContent ? ui.clearCaption(c).then(sync) : Promise.resolve();
  }
  /** 待機に戻ってから字幕を消す。パネルの返事は次の頼みまで残す。星だけのときの返事は読む時間だけ残す */
  function clearLater() {
    cancelClear();
    const reply = S.cap?.who === 'ai';
    if (S.panel && reply) return;
    const ms = reply
      ? Math.min(ui.sec('--dur-read-max'), ui.sec('--dur-read') + S.cap!.text.length * ui.sec('--dur-read-ch')) * 1000
      : ui.sec('--dur-beat') * 2 * 1000; // モックの idle の前の間
    S.clearT = setTimeout(() => {
      S.clearT = 0;
      if (busy() || S.view === 'listening' || (S.panel && S.cap?.who === 'ai') || bubble.matches(':hover')) return;
      void clearCap();
    }, ms);
  }
  function showCap(text: string, who: 'ai' | 'human', all = true) {
    cancelClear();
    const el = capEl(); el.style.opacity = '';
    const h = ui.caption(el, text, { who }) as Caption;
    if (all) h.all();
    S.cap = { who, text, h, n: h.spans.length };
    if (who === 'human') { last.req = text; last.reply = ''; setReq(''); } else setReq(last.req);
    scrollTo(0);
    sync();
    return h;
  }
  /** 返事が終わったら、区切りごとの字幕を返事の全文に替えて残す（読み返せるように） */
  function settle() {
    if (last.reply && (!S.cap || S.cap.who === 'ai') && S.cap?.text !== last.reply) showCap(last.reply, 'ai');
    clearLater();
  }
  /** 字幕の入れ物（パネルの欄・吹き出しの字幕）のスクロール */
  const scroller = () => (S.panel ? log : capEl());
  function scrollTo(top: number) { scroller().scrollTop = top; }
  /** 読み上げている語が見えるように、入れ物の中だけをスクロールする（窓や外の入れ物は動かさない） */
  function follow(span: HTMLElement | undefined) {
    const box = scroller();
    if (!span || box.scrollHeight <= box.clientHeight) return;
    const b = box.getBoundingClientRect(), r = span.getBoundingClientRect();
    if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom;
    else if (r.top < b.top) box.scrollTop -= b.top - r.top;
  }
  /** 聞き取りの途中：前に出した語はそのまま、新しい語だけ 1 つずつ出す */
  function liveCap(text: string) {
    cancelClear();
    last.req = text; last.reply = ''; setReq('');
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
  // 作業中：入力が空なら「止める」、文字があれば「止めて送る」（今の作業を止めて新しい頼みとして送る。声の割り込みと同じ）
  function slotForInput() {
    const text = !!inp.value.trim(), b = busy() || !!S.borrow;
    const label = b ? 'btn.send.over' : 'btn.send';
    if (sendB.dataset.i18nLabel !== label) { sendB.dataset.i18nLabel = label; A.i18n.apply(slot); }
    setSlot(text ? 'send' : b ? 'stop' : null);
  }

  // ---------- 状態の見た目 ----------
  function viewOf(): CharacterState {
    if (S.off || S.base === 'off' || S.restarting) return 'off';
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
    // 作業が終わって待機に戻ったら、返事は全文にして残し（パネル）、星だけのときは読む時間の後に消す
    if ((m === 'on' || m === 'muted') && (BUSY.has(prev) || prev === 'listening')) settle();
  }
  function clearHold() { if (S.holdT) { clearTimeout(S.holdT); S.holdT = 0; } }

  // ---------- 止める（星・キャラ・止めるボタン・Esc・知らせの ×） ----------
  function stopAll() {
    clearHold();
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
  /** トレイ・星のメニューの文言（マイクを切る／入れる）のために、本体へ今を知らせる */
  const menuState = () => call(bridge.invoke('win:menuState', { muted: S.muted, off: S.off }));
  function setOff(off: boolean, { silent = false } = {}) {
    if (S.off === off) return;
    if (off && busy()) { call(bridge.invoke('agent:stop', undefined)); call(bridge.invoke('voice:stopSpeaking', undefined)); call(bridge.invoke('computer:stop', undefined)); }
    S.off = off;
    call(bridge.invoke('app:setOff', { off }));
    // OFF はマイクも止める。ON に戻すと、ミュートにする前のマイクの状態に戻る（Q-01）
    call(bridge.invoke('voice:setMic', { on: !off && !S.muted }));
    charEl.setAttribute('aria-checked', String(!off));
    menuState();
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
    menuState();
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
    // 開いたら直前の 1 往復を出す（星だけのときに消えた返事も、パネルでは読み返せる）。閉じたら吹き出しは読む時間の後に消す
    if (open && S.cap?.who === 'ai') setReq(last.req);
    else if (open && !S.cap && last.reply && !busy()) showCap(last.reply, 'ai');
    else if (!open && !busy()) clearLater();
    const k = ui.num('--sz-orb') / ui.num('--sz-panel-w');
    if (open) {
      if (!bubble.hidden) ui.hide(bubble);
      panel.hidden = false;
      setChip(upKindOf(upState), true);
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
  // 右クリック：トレイと同じメニュー（パネル・設定・マイク・終了）。左クリックの動きは変えない
  const menu = (e: MouseEvent) => { e.preventDefault(); call(bridge.invoke('win:menu', undefined)); };
  orb.addEventListener('contextmenu', menu);
  charEl.addEventListener('contextmenu', menu);
  $('[data-min]').addEventListener('click', () => void setPanel(false));
  // 返事の吹き出し：押すとパネルが開いて返事が残る。載せている間は消さない
  bubble.addEventListener('click', () => { if (!S.panel) void setPanel(true); });
  bubble.addEventListener('mouseenter', cancelClear);
  bubble.addEventListener('mouseleave', () => { if (!busy() && S.view !== 'listening' && S.cap) clearLater(); });
  $('[data-settings]').addEventListener('click', () => { ui.sfx('tick'); call(bridge.invoke('win:open', { page: 'settings' })); });
  mic.addEventListener('click', () => setMuted(!S.muted));
  stopB.addEventListener('click', stopAll);
  $('[data-toast-stop]').addEventListener('click', stopAll);
  inp.addEventListener('input', slotForInput);
  comp.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = inp.value.trim();
    // 空の Enter は何もしない。プレビューのコメントがあればコメントだけでも送る（Pleiad の送り方と同じ）
    if ((!text && !hasPreviewNotes()) || S.off) return;
    // 作業中なら、今の作業を止めて新しい頼みとして送る（読み上げ・操作・借りているマウスを止める。
    // エージェントは agent:send が前の頼みを止めてから始める）。前の頼みの終わりの知らせは字幕に出さない
    if (busy() || S.borrow) {
      call(bridge.invoke('voice:stopSpeaking', undefined));
      call(bridge.invoke('computer:stop', undefined));
      endBorrow(true); setWhere(null); clearHold();
    }
    inp.value = '';
    ui.sfx('send');
    showCap(text, 'human');
    slotForInput();
    S.sending++;
    // content:send は agent:send と同じ。プレビューのコメントと書き込みを足して送る（src/main/content/pleiad-host.ts）
    bridge.invoke('content:send', { text, via: 'text' }).catch(() => undefined).finally(() => { S.sending--; });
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
      clearHold();
      const next = state === 'muted' ? 'on' : state;
      const apply = () => { S.base = next; setWhere(where ?? null); render(); };
      // 考える・操作する → 待機 は 1 拍待つ。その間に話し始めたら（声の用意の間）、待機を挟まずに話すへ移る
      // 話す → 待機 も同じ（返事を出し終えた知らせと、読み上げが続く知らせが前後して届く間に待機を見せない）
      if (next === 'on' && (S.view === 'thinking' || S.view === 'operating' || S.view === 'speaking')) {
        S.holdT = setTimeout(() => { S.holdT = 0; apply(); }, ui.sec('--dur-beat') * 1000);
        return;
      }
      apply();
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
      // 止めた読み上げの終わり（今の字幕でない区切り）は出さない。新しい頼みを送った直後も同じ
      if (done && (S.sending || S.cap?.text !== text)) return;
      if (!S.cap || S.cap.who !== 'ai' || S.cap.text !== text) showCap(text, 'ai', false);
      const h = S.cap!.h;
      if (typeof wordIndex === 'number') { for (let i = 0; i <= wordIndex; i++) h.light(i); follow(h.spans[wordIndex]); }
      if (done) h.all();
    }),
    bridge.on('agent:stream', (ev) => {
      if (S.off) return;
      // 作業中に送り直したとき、前の頼みの終わり（途中までの返事）は出さない
      if (S.sending && (ev.type === 'end' || ev.type === 'error')) return;
      if (ev.type === 'end' && ev.text) last.reply = ev.text;
      // 読み上げ（voice:speaking）が字幕を出すときはそちらに任せる。来ないとき（文字だけ）は、終わりに全文を出す
      if (ev.type === 'end' && ev.text && !(S.cap?.who === 'ai' && S.cap.text === ev.text) && S.view !== 'speaking') {
        showCap(ev.text, 'ai'); if (!busy()) clearLater();
      }
      if (ev.type === 'error') {
        const msg = t(ev.message);
        const primary = msg && msg !== ev.message ? msg : t('agent.error.net');
        const extra = ev.supplement && t(ev.supplement);
        showCap(extra && extra !== ev.supplement ? primary + ' ' + extra : primary, 'ai');
        if (!busy()) clearLater();
      }
    }),
    bridge.on('computer:borrow', ({ phase, seconds }) => onBorrow(phase, seconds)),
    bridge.on('win:mainMode', ({ mode }) => void setPanel(mode === 'panel', { fromMain: true })),
    bridge.on('win:menuAction', ({ action }) => { if (action === 'mic' && !S.off) setMuted(!S.muted); }),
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
    bridge.on('update:state', (s) => applyUpdate(s)),
  ];

  // ---------- 更新（update:state。モック mockups/update の setChip・chipEl） ----------
  // パネルの見出しに、準備できたら［再起動して更新］、作業中に押したら［作業のあとで再起動 ×］、
  // 失敗したら［更新を再試行］、署名のない Mac で新しい版があれば［ダウンロード］を出す。
  const upSlot = $('[data-up]');
  let upState: UpdateState | null = null;
  let upChip: HTMLElement | null = null;
  let upKind: string | null = null;
  let upSeen = false;
  const tf = (k: string, o: Record<string, string>) => t(k).replace(/\{(\w+)\}/g, (_, n: string) => o[n] ?? '');
  const escHtml = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
  const upKindOf = (s: UpdateState | null): string | null => {
    if (!s || !s.enabled) return null;
    if (s.restarting) return 'restarting';
    if (s.waiting) return 'waiting';
    if (s.phase === 'ready') return 'ready';
    if (s.phase === 'error') return 'error';
    if (s.phase === 'available' && s.mode === 'page') return 'page';
    return null;
  };
  function upChipEl(kind: string): HTMLElement {
    const ver = upState?.version ?? '';
    if (kind === 'waiting') {
      const w = document.createElement('span');
      w.className = 'up-wait'; w.setAttribute('role', 'status');
      w.innerHTML = `${ui.icon('u-clock')}<span>${escHtml(t('update.after'))}</span><button class="ui-btn" type="button" data-icon="close" aria-label="${escHtml(t('update.cancel'))}" data-tip data-tip-side="bottom" data-act="cancel"></button>`;
      return w;
    }
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'up-chip'; b.dataset.k = kind; b.dataset.press = ''; b.dataset.pressScale = '--press-chip';
    if (kind === 'restarting') {
      b.setAttribute('aria-disabled', 'true');
      b.innerHTML = `${ui.icon('u-spin')}<span>${escHtml(t('update.restarting'))}</span>`;
    } else if (kind === 'error') {
      b.innerHTML = `${ui.icon('u-alert')}<span>${escHtml(t('update.retry'))}</span>`;
      b.setAttribute('aria-label', tf('update.aria.error', { label: t('update.retry') }));
      b.dataset.act = 'retry';
    } else if (kind === 'page') {
      b.innerHTML = `${ui.icon('u-up')}<span>${escHtml(t('update.download'))}</span>`;
      b.setAttribute('aria-label', tf('update.aria.download', { label: t('update.download'), version: ver }));
      b.dataset.act = 'open';
    } else {
      b.innerHTML = `${ui.icon('u-up')}<span>${escHtml(t('update.restart'))}</span>`;
      b.setAttribute('aria-label', tf('update.aria.install', { label: t('update.restart'), version: ver }));
      b.dataset.act = 'install';
    }
    return b;
  }
  function spinUp(scope: Element) {
    scope.querySelectorAll('use[href="#i-u-spin"]').forEach((u) => {
      const svg = u.closest('svg') as (SVGElement & { __upSpin?: boolean }) | null;
      if (!svg || svg.__upSpin) return;
      svg.__upSpin = true; svg.classList.add('spin');
      if (!ui.reduce) ui.animate(svg, { rotate: 360 }, { duration: ui.sec('--dur-up-spin'), ease: 'linear', repeat: Infinity });
    });
  }
  function setChip(kind: string | null, instant = false) {
    if (kind === upKind && (kind === null || upChip)) return;
    const old = upChip; upChip = null; upKind = kind;
    // パネルを閉じている間は幅を測れないので、開いたときに instant で作り直す
    if (!S.panel) {
      old?.remove();
      ui.animate(upSlot, { width: 0 }, { duration: 0 });
      upKind = null;
      return;
    }
    let el: HTMLElement | null = null, w = 0;
    if (kind) {
      el = upChipEl(kind); el.style.opacity = '0';
      upSlot.append(el); ui.mount(el.parentNode as HTMLElement); spinUp(el);
      w = el.offsetWidth + ui.num('--sp-1'); upChip = el;
    }
    if (instant) {
      old?.remove();
      ui.animate(upSlot, { width: w }, { duration: 0 });
      if (el) el.style.opacity = '1';
      return;
    }
    if (old) ui.move(old, { opacity: 0, scale: 0.9 }, 'press', '--dur-fast').then(() => old.remove());
    ui.move(upSlot, { width: w }, 'morph');
    if (el) {
      ui.animate(el, ui.reduce ? { opacity: 0 } : { opacity: 0, scale: 0.86, x: 8 }, { duration: 0 });
      ui.move(el, { opacity: 1, scale: 1, x: 0 }, 'pop', '--dur-base');
    }
  }
  function applyUpdate(s: UpdateState) {
    upState = s;
    // 再起動に入ったらキャラを休ませる（モックの restarting は setState('off')）
    const restarting = !!(s.restarting && s.enabled);
    if (S.restarting !== restarting) { S.restarting = restarting; render(); }
    // 更新した直後の起動：字幕で 1 回だけ知らせる（声では言わない）
    if (s.updated && !upSeen) {
      upSeen = true;
      if (!S.off) showCap(tf('update.done', { version: s.updated }), 'ai');
      call(bridge.invoke('update:seen', undefined));
    }
    setChip(upKindOf(s));
  }
  upSlot.addEventListener('click', (e) => {
    const b = (e.target as Element | null)?.closest('[data-act]');
    if (!b || b.getAttribute('aria-disabled') === 'true') return;
    const act = (b as HTMLElement).dataset.act;
    ui.sfx('tick');
    if (act === 'install' || act === 'open') call(bridge.invoke('update:install', undefined));
    else if (act === 'cancel') call(bridge.invoke('update:cancel', undefined));
    else if (act === 'retry') call(bridge.invoke('update:check', undefined));
  });
  const onLang = () => {
    if (!upState) return;
    upChip?.remove(); upChip = null; upKind = null;
    setChip(upKindOf(upState), true);
  };
  addEventListener('albireo:lang', onLang);
  bridge.invoke('update:state', undefined).then((s) => applyUpdate(s)).catch(() => undefined);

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
    scrolls.forEach((s) => s.off());
    offs.forEach((f) => f());
    removeEventListener('albireo:lang', onLang);
    removeEventListener('keydown', onKey);
    removeEventListener('mousemove', onMove);
    document.documentElement.removeEventListener('mouseleave', onLeave);
    offSettings();
    chs.forEach((c) => c.destroy());
    cancelClear(); endBorrow(false);
  };
}
