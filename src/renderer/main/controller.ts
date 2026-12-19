// 案 A のメインの画面の動きと状態。持ち主：単位 A。
// 写し元：mockups/main/main.html（状態 7 つ・ON/OFF・マイク・送る/止める・字幕・音）と desk.html（星・吹き出し・開閉・借りる知らせ）。
// 止める仕組み（承認済み 2026-12-17。docs/ui-rules.md の「AI の作業を止める」）：止めるのはトパーズの ■ 1 種類で、
//   吹き出し・パネルの入力欄・マウスを借りる知らせに同じ形で出す。どこでも効く Ctrl+Alt+Esc（登録は C）。
//   Esc 単独で止まるのは、この窓に焦点があるときと、本物のマウスを借りる知らせが出ている間だけ。
//   星を押したら、作業中でも開く（止めない）。キャラを押したときは、作業中なら止める・そうでなければ ON/OFF。
//   止めた後は途中までの字幕を薄く残し、札を「止めました」と止まった時間に替え、［続ける］を出す。
//   作業中に足した頼み（打っても話しても）は止めずに次の区切りで AI に渡す（Pleiad の途中送信）。
//   経過時間は作業の始めから札の横に出す。
import type { CharacterState, MainLayout, OperatingWhere } from '@shared/app';
import { ATTACH_DROP_RADIUS, ATTACH_FILE_BYTES, ATTACH_ITEM_LIMIT, type AttachAddReq, type AttachItem, type AttachRejection, type AttachState } from '@shared/attach';
import type { ComputerAsk } from '@shared/computer';
import type { SentPicture } from '@shared/content';
import type { Settings } from '@shared/settings';
import type { UpdateState } from '@shared/update';
import { Albireo, type CharacterHandle } from '../foundation';
import { liveSettings } from '../foundation/live-settings';
import { hasPreviewNotes } from '../pleiad-adapter/MainNotes';
import { startNotesBar } from './notes-bar';
import { ORBIT, orbitAngle, orbitPoint } from './orbit';

type Shine = { color: string; hi: string; gl: number; gp: number; sp: number };
type Caption = { spans: HTMLElement[]; light(i: number): void; all(): void; push(i: number): void };
type Borrow = 'borrowing' | 'yielded' | 'returned';

// 入力の縁の光：待機は無彩色、聞く＝サファイア（人）、考える・操作・話す＝トパーズ（AI）
const SHINE: Partial<Record<CharacterState, Shine>> = {
  on: { color: '--c-ink-4', hi: '--c-ink-2', gl: 0.7, gp: 6, sp: 1 },
  muted: { color: '--c-ink-4', hi: '--c-ink-3', gl: 0.25, gp: 5, sp: 0.6 },
  listening: { color: '--c-human', hi: '--c-human-hi', gl: 1, gp: 8, sp: 1.4 },
  thinking: { color: '--c-ai', hi: '--c-ai-hi', gl: 1, gp: 10, sp: 2.6 },
  operating: { color: '--c-ai', hi: '--c-ai-hi', gl: 1, gp: 8, sp: 1.6 },
  speaking: { color: '--c-ai', hi: '--c-ai-hi', gl: 0.9, gp: 7, sp: 1.2 },
};
// 札（モック stop.html の CHIP）。考える・話すは状態の言葉、止めた後は「止めました」
type Chip = Exclude<OperatingWhere, null> | 'thinking' | 'speaking' | 'stopped';
const CHIPS: Record<Chip, [string, string]> = {
  thinking: ['sparkle', 'status.thinking'],
  browser: ['globe', 'where.browser'],
  app: ['app', 'where.app'],
  mouse: ['cursor', 'where.mouse'],
  // ログイン（03-login）とロボットの確認（04-captcha）。文は辞書の決まった文言（title を載せない）
  login: ['globe', 'where.login'],
  loginWait: ['key', 'where.loginWait'],
  handoff: ['hand', 'where.handoff'],
  speaking: ['sound', 'status.speaking'],
  stopped: ['stop', 'where.stopped'],
};
/** 札の文を辞書の決まった文言にする場所（title を載せない。03・04） */
const FIXED = new Set<Chip>(['login', 'loginWait', 'handoff']);
/** 人の番の札（ここへ移るとき・ここから戻るときは、文だけでなく札ごと替える。stop の「止めました」と同じ区切り） */
const EDGE = new Set<Chip>(['stopped', 'loginWait', 'handoff']);
/** 経過時間の 1 秒（表示の刻み。待ちではない） */
const SECOND = 1000;
/** 経過時間の書き方（1 時間を超えたら h:mm:ss、それまでは m:ss） */
const fmt = (sec: number) => {
  const s = Math.floor(sec), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};
const BUSY = new Set<CharacterState>(['thinking', 'operating', 'speaking']);
// 状態の変わり目の小さな音（Q-05）。ON/OFF・ミュート・送る・開閉・借りるは、その操作のところで鳴らす
const STATE_SFX: Partial<Record<CharacterState, string>> = { listening: 'listen', thinking: 'tick', operating: 'tick' };
// ポインターの下にあればクリックを受ける部品（ほかは下の窓へ通す）
const HIT = '.b-orb, .orbit .planet, .rec-badge, .bubble, .panel, .b-toast, .att-list, .etab';
/** 星を押してから、引いて動かすとみなすまでの距離（CSS px。承認済み 2026-12-18。これより短ければクリック） */
const DRAG_PX = 6;
/** 開いた画面の見出しを掴んでから、引くとみなすまでの距離（CSS px。見出しはクリックで何も起きないので短く） */
const HEAD_DRAG_PX = 3;
/** 矢印キーで星を動かす幅（CSS px）。Shift を押していれば大きく */
const NUDGE = 16;
const NUDGE_BIG = 64;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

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
      'agent.error.plan': 'Fireworks で利用が止められています。Fireworks の Billing でプランと支払い状況を確認してください。',
      'agent.error.ended': 'Fireworks のプランが終了しました。Fireworks で再開の手続きをしてください。',
      'agent.error.refused': 'このキーでは選んだモデルを使えません。設定でモデルを選び直すか、既定のモデルに戻してください。',
      'agent.error.net': 'AI につながりませんでした。少し置いてもう一度どうぞ。',
      'agent.error.limit': '利用上限に達しました。しばらくするとまた使えます。ほかに使えるエージェントがあれば自動で切り替えます。',
      'agent.error.tool': '操作の途中でうまくいきませんでした。',
      'agent.error.history': '会話の記録を読めませんでした。',
      'agent.error.image': '画像を処理できませんでした。別の画像でお試しください。',
      'voice.error': '声の用意ができていません。文字での指示は使えます。',
      'voice.stt.unavailable': '声を聞き取る用意ができていません。文字での指示は使えます。',
      'voice.tts.unavailable': '声で返す用意ができていません。返事は字幕に出ます。',
      'voice.mic.denied': 'マイクの許可がありません。OS の設定で許可してください。',
      'voice.mic.unavailable': 'マイクを開けませんでした。ほかのアプリが使っていないか確かめてください。',
      'voice.models.downloading': '音声モデルを取り直しています（{percent}%）。終わるまで声には反応しません。',
      'voice.download.network': '音声モデルを取り直せませんでした。ネットワークを確かめて、マイクを入れ直してください。文字での指示は使えます。',
      'voice.download.space': '音声モデルを置く場所が足りません。ディスクの空きを作ってから、マイクを入れ直してください。',
      'voice.download.checksum': '音声モデルを確かめられませんでした。少し置いてから、マイクを入れ直してください。',
      'kbd.esc': 'Esc',
      'where.stopped': '止めました',
      'btn.go': '続ける',
      'btn.done': '終わった',
      'btn.save': '保存',
      'btn.cancel': 'やめる',
      'att.open': '{name} を窓で開く',
      'att.more': '添付 {n} 件の一覧を開く',
      'att.more.n': '+{n}',
      'att.count': '添付 {n} 件',
      'att.comments': 'コメント {n} 件',
      'att.lines': '線だけ',
      'att.kind.image': '画像',
      'att.kind.file': 'ファイル',
      'att.kind.text': 'テキスト',
      'att.remove': '{name} を外す',
      'att.added': '{name} を添付しました',
      'att.error.tooMany': '添付できるのは 1 回に {n} 件までです。',
      'att.error.tooLarge': '{name} は大きすぎて添付できません（1 ファイル {mb}MB まで）。',
      'att.error.unreadable': '{name} を添付できませんでした。',
      'ask.login': '{site} のログイン情報を入れてください',
      'ask.loginFail': '{site} にログインできませんでした',
      'ask.user': 'ユーザー名',
      'ask.pass': 'パスワード',
      'steer.pending': '次の区切りで渡します',
      'toast.back.sub': '手が止まったら、また借ります',
      'composer.ph.stopped': '指示を変えて続ける',
      'greet.done': 'よろしくお願いします。用があれば、ここを押すか話しかけてください。',
      'greet.ready': 'お待たせしました。用があれば、ここを押すか話しかけてください。',
      'btn.pin': '最前面に置く',
      'btn.unpin': '最前面をやめる',
      'orb.show': 'Albireo を表示',
    },
    en: {
      'kbd.stop': 'Ctrl Alt Esc',
      'agent.error.noKey': 'No AI key yet. Add one in Settings.',
      'agent.error.key': 'The AI key was rejected. Check it in Settings.',
      'agent.error.model': 'No AI is selected. Pick one in Settings.',
      'agent.error.billing': 'Your Fireworks account is suspended. Check your usage limits and payments in Fireworks Billing.',
      'agent.error.payment': 'Your Fireworks plan is inactive. Check your payment status in Fireworks Billing.',
      'agent.error.plan': 'Fireworks has blocked access for this account. Check your plan and payments in Fireworks Billing.',
      'agent.error.ended': 'Your Fireworks plan has ended. Resubscribe at Fireworks to continue.',
      'agent.error.refused': "This key can't use the selected model. Pick another model in Settings, or go back to the default.",
      'agent.error.net': "Couldn't reach the AI. Try again in a moment.",
      'agent.error.limit': 'Usage limit reached. It will reset after a while. If another agent is available, we’ll switch automatically.',
      'agent.error.tool': 'Something went wrong during the action.',
      'agent.error.history': "Couldn't read the conversation history.",
      'agent.error.image': "Couldn't process the image. Try a different image.",
      'voice.error': "Voice isn't ready. You can still type instructions.",
      'voice.stt.unavailable': "Voice input isn't ready. You can still type instructions.",
      'voice.tts.unavailable': "Voice output isn't ready. Replies will appear as captions.",
      'voice.mic.denied': 'Microphone access is not allowed. Allow it in the OS settings.',
      'voice.mic.unavailable': "Couldn't open the microphone. Check whether another app is using it.",
      'voice.models.downloading': 'Downloading the voice models again ({percent}%). Voice input is paused until it finishes.',
      'voice.download.network': "Couldn't download the voice models. Check the network, then turn the microphone off and on. You can still type instructions.",
      'voice.download.space': 'Not enough disk space for the voice models. Free disk space, then turn the microphone off and on.',
      'voice.download.checksum': "Couldn't verify the voice models. Wait a while, then turn the microphone off and on.",
      'kbd.esc': 'Esc',
      'where.stopped': 'Stopped',
      'btn.go': 'Continue',
      'btn.done': 'Done',
      'btn.save': 'Save',
      'btn.cancel': 'Cancel',
      'att.open': 'Open {name} in a window',
      'att.more': 'Open list of {n} attachments',
      'att.more.n': '+{n}',
      'att.count': '{n} attachments',
      'att.comments': '{n} comments',
      'att.lines': 'Lines only',
      'att.kind.image': 'Image',
      'att.kind.file': 'File',
      'att.kind.text': 'Text',
      'att.remove': 'Remove {name}',
      'att.added': 'Attached {name}',
      'att.error.tooMany': 'You can attach up to {n} items at a time.',
      'att.error.tooLarge': '{name} is too large to attach (up to {mb}MB per file).',
      'att.error.unreadable': "Couldn't attach {name}.",
      'ask.login': 'Enter your sign-in details for {site}',
      'ask.loginFail': "Couldn't sign in to {site}",
      'ask.user': 'Username',
      'ask.pass': 'Password',
      'steer.pending': 'Will pass to the AI at the next break',
      'toast.back.sub': "I'll borrow it again when you stop",
      'composer.ph.stopped': 'Change the instruction and continue',
      'greet.done': "Nice to meet you. I'll be right here. Click me or just talk.",
      'greet.ready': 'All set. Click me or just talk whenever you need me.',
      'btn.pin': 'Keep on top',
      'btn.unpin': 'Stop keeping on top',
      'orb.show': 'Show Albireo',
    },
  });
  ui.mount(root);

  const shell = root, orb = $('[data-orb]'), bubble = $('[data-bubble]'), panel = $('[data-panel]');
  const log = $('[data-log]'), reqEl = $('[data-req-p]');
  const charEl = $('[data-char]'), comp = $<HTMLFormElement>('[data-comp]'), mic = $('[data-mic]');
  const inp = $<HTMLInputElement>('[data-inp]'), slot = $('[data-slot]');
  const brow = $('[data-brow]'), bslot = $('[data-bslot]'), bsteer = $('[data-bsteer]'), psteer = $('[data-steer]');
  // 人に頼む欄（03-login・04-captcha）。ログインの欄は吹き出しとパネルに 1 つずつあり、値は両方に写す
  const askB = $('[data-ask]'), askP = $('[data-ask-p]'), bdone = $('[data-bdone]');
  const forms = [askB, askP].map((box) => box.querySelector<HTMLFormElement>('[data-lform]')!);
  // 入れ物ごとのボタン（モックの BTN。残るボタンは滑り、消えるボタンは縮んで消え、新しいボタンははねて出る）
  const slotBtns: Record<string, HTMLElement> = { done: $('[data-done]'), stop: $('[data-stop]'), send: $('[data-send]'), go: $('[data-go]') };
  const bslotBtns: Record<string, HTMLElement> = { stop: $('[data-bstop]'), go: $('[data-bgo]') };
  const toast = $('[data-toast]'), t1 = $('[data-t1]'), t2 = $('[data-t2]'), live = $('[data-live]');
  const pinBtn = $('[data-pin]'), etab = $('[data-etab]'), head = $('.panel > header'), recBadge = $('[data-recbadge]');
  const orbit = $('[data-orbit]'), orbitItems = $('[data-orbit-items]'), pend = $('[data-pend]'), charWrap = $('[data-charwrap]');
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
    act: null as null | { k: Exclude<OperatingWhere, null>; text?: string }, // この作業で最後に動いた道具の場所と title（道具の間も札に残す）
    view: 'on' as CharacterState, // いま見せている状態
    off: false, muted: false, panel: false,
    borrow: null as Borrow | null,
    ask: null as ComputerAsk | null, // 人に頼んでいる欄（computer:ask）
    askSpeech: '', // ログインを頼む文（声で読む。字幕には出さない）
    cap: null as null | { who: 'ai' | 'human'; text: string; h: Caption; n: number },
    clearT: 0 as ReturnType<typeof setTimeout> | 0, toastT: 0 as ReturnType<typeof setTimeout> | 0,
    busyLabel: false,
    sending: 0, // 送った頼みを本体が受け取るまで（その間に来る前の頼みの終わり・読み上げの止まりは字幕に出さない）
    holdT: 0 as ReturnType<typeof setTimeout> | 0, // 考える・操作する → 待機 の間を 1 拍待つ（すぐ話し始めるなら待機を挟まない）
    restarting: false, // 更新で再起動に入った（キャラを休ませる）
    running: false, // 本体の頼みが走っている（agent:stream の start から end まで）
    stopped: false, // 人が止めた後（「止めました」と［続ける］を出す。次の頼みか［続ける］まで）
    hidBub: false, // 止めた後の吹き出しを、字幕が消える時間の後に閉じた
    t0: 0, // 作業を始めた時刻（経過時間の起点。0 は作業していない）
    frozen: 0, // 止めた時の経過時間（秒）。［続ける］・言い直しはここから数える
    steers: new Set<string>(), // 足した頼みのうち、まだ AI に渡っていないもの（agent:steer の pending）
  };
  const capEl = () => $(S.panel ? '[data-cap-p]' : '[data-cap]');
  const whereEl = () => $(S.panel ? '[data-where-p]' : '[data-where]');
  const busy = () => BUSY.has(S.view);
  const say = (k: string) => { live.textContent = t(k); };

  // ---------- 置き場（承認済み 2026-12-18。本体の main-window.ts が win:layout で渡す） ----------
  /** いまの置き場（開く向き・星と開いた画面の位置・隠しているか・ピン留め） */
  let lay: MainLayout | null = null;
  /** 星を引いて動かした直後（その後の click で開かない） */
  let dragged = false;
  /** 本体へ知らせた「書きかけがあるか」 */
  let draftOn = false;
  const px = (n: number) => `${Math.round(n)}px`;
  function applyLayout(l: MainLayout) {
    const was = lay;
    lay = l;
    shell.style.setProperty('--orb-x', px(l.orb.x));
    shell.style.setProperty('--orb-y', px(l.orb.y));
    shell.style.setProperty('--pan-x', px(l.panel.x));
    shell.style.setProperty('--pan-y', px(l.panel.y));
    shell.style.setProperty('--pan-dx', px(l.panel.x - l.orb.x));
    shell.style.setProperty('--pan-dy', px(l.panel.y - l.orb.y));
    shell.dataset.ox = l.dir.x;
    shell.dataset.oy = l.dir.y;
    shell.toggleAttribute('data-toast-flip', l.toastFlip);
    // 札（ツールチップ）は開く側に出す
    const side = l.dir.x === 'left' ? 'left' : 'right';
    orb.dataset.tipSide = side;
    recBadge.dataset.tipSide = side;
    // ピン留め
    pinBtn.setAttribute('aria-pressed', String(l.pinned));
    const pinKey = l.pinned ? 'btn.unpin' : 'btn.pin';
    if (pinBtn.dataset.i18nLabel !== pinKey) { pinBtn.dataset.i18nLabel = pinKey; A.i18n.apply(head); }
    // 隠す・戻す（隠すときは吹き出しと知らせも下げる。端のタブは星のあった側）
    const hid = !!l.hidden;
    shell.toggleAttribute('data-hidden', hid);
    if (l.hidden) {
      etab.dataset.side = l.hidden.side;
      etab.dataset.tipSide = l.hidden.side === 'right' ? 'left' : 'right';
      shell.style.setProperty('--tab-y', px(l.hidden.tabY));
    }
    if (hid && !was?.hidden) {
      if (!bubble.hidden) { shown.set(bubble, false); bubble.hidden = true; }
      if (!toast.hidden) ui.hide(toast, { y: ui.num('--sz-rise') });
      etab.hidden = false;
      ui.fade(etab, { opacity: [0, 1] }, '--dur-base');
    } else if (!hid && was?.hidden) {
      etab.hidden = true;
      ui.animate(orb, ui.reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6 }, { duration: 0 });
      ui.move(orb, { opacity: 1, scale: 1 }, 'pop');
      sync();
    } else etab.hidden = !hid;
    if (!hid) requestAnimationFrame(reportHome);
  }
  /** 隠していた星を戻す */
  function unhide() {
    if (!lay?.hidden) return;
    call(bridge.invoke('win:place', { action: 'show' }));
  }
  /** 入力欄（頼み・ログインの欄）に書きかけがあるかを本体へ知らせる（ほかのアプリを押したとき、畳まずに後ろへ回す） */
  function syncDraft() {
    const on = !!inp.value.trim() || forms.some((f) => [...f.querySelectorAll('input')].some((i) => !!(i as HTMLInputElement).value));
    if (on === draftOn) return;
    draftOn = on;
    call(bridge.invoke('win:draft', { on }));
  }

  // ---------- 出し入れ（モックの presence。消える途中でまた出ても、消し終わりで隠さない） ----------
  const shown = new WeakMap<HTMLElement, boolean>();
  function presence(el: HTMLElement, on: boolean, instant = false) {
    if ((shown.get(el) ?? !el.hidden) === on) return;
    shown.set(el, on);
    if (instant) { el.hidden = !on; el.style.opacity = ''; el.style.transform = ''; return; }
    const y = ui.num('--sz-rise');
    if (on) {
      el.hidden = false;
      ui.animate(el, ui.reduce ? { opacity: 0 } : { opacity: 0, y, scale: 0.96 }, { duration: 0 });
      ui.move(el, { opacity: 1, y: 0, scale: 1 }, 'pop', '--dur-base');
    } else {
      ui.move(el, { opacity: 0, y, scale: 0.96 }, 'pop', '--dur-fade').then(() => { if (shown.get(el) === false) el.hidden = true; });
    }
  }

  // ---------- 吹き出し（星の形のとき、字幕・札・■・［続ける］・渡すのを待つ行があるときだけ） ----------
  function sync(instant = false) {
    if (S.panel) return;
    const text = !!capEl().textContent?.trim(), chip = shown.get(whereEl()) ?? !whereEl().hidden;
    const row = bslotKinds().length > 0, steer = S.steers.size > 0;
    bubble.classList.toggle('has-row', row);
    bubble.classList.toggle('no-text', !text && !steer);
    brow.hidden = !(chip || row);
    const on = !S.hidBub && (text || chip || row || steer || !!S.ask);
    // 隠している間に吹き出しを出すときは、星を戻す（モックの setBubble）
    if (on && lay?.hidden) unhide();
    presence(bubble, on, instant);
  }

  // ---------- 場所の札と経過時間（モックの chipHTML・setTm） ----------
  /**
   * 札の中身。text は AI が道具に付けた title（承認済み 2026-12-17 の 01-activity）。無ければ k の決まった文言。
   * 作業中は、道具の間（thinking）も前の文とアイコンを残す（S.act）。「考えています」は最初の道具の前と［続ける］の直後だけ
   */
  type ChipSpec = { k: Chip; text?: string };
  const chipKey = (c: ChipSpec) => `${c.k}|${c.text ?? ''}`;
  function chipSpec(): ChipSpec | null {
    if (S.view === 'off') return null;
    if (S.stopped) return { k: 'stopped' };
    if (S.view === 'speaking') return { k: 'speaking' };
    if (S.view === 'operating' || (S.view === 'thinking' && S.act)) {
      const a = S.act ?? { k: S.where ?? 'app' };
      // マウスを借りている間は、アイコンだけ cursor にして文は title のまま
      return { k: S.borrow === 'borrowing' ? 'mouse' : a.k, text: a.text };
    }
    if (S.view === 'thinking') return { k: 'thinking' };
    return null;
  }
  /** 札の横の時間。話している間は出さない。止めた後は止まった時間 */
  function tmOf(kind: Chip | null): number | null {
    if (!kind || kind === 'speaking') return null;
    if (kind === 'stopped') return S.frozen > 0 ? S.frozen : null;
    return S.t0 ? Math.max(0, Math.floor((Date.now() - S.t0) / SECOND)) : null;
  }
  function setTm(el: HTMLElement, tm: number | null, instant: boolean) {
    if (tm === null) { el.hidden = true; return; }
    const text = fmt(tm);
    if (el.textContent !== text) el.textContent = text;
    if (el.hidden) { el.hidden = false; if (!instant) ui.fade(el, { opacity: [0, 1] }, '--dur-base'); }
  }
  const chipText = (w: HTMLElement) => w.children[1] as HTMLElement;
  /** 文が 1 行に入らず切れたときだけ、全文をツールチップに出す（モックの fitTip） */
  function fitTip(w: HTMLElement) {
    const s = chipText(w);
    if (s.scrollWidth > s.clientWidth + 1) { w.setAttribute('aria-label', s.textContent ?? ''); ui.bindTip(w); }
    else { if (w.matches(':hover')) ui.hideTip(); w.removeAttribute('aria-label'); }
  }
  /** 札の中身を入れる（アイコン・文）。title はそのまま、無ければ辞書の文言 */
  function fillChip(w: HTMLElement, c: ChipSpec) {
    const [ic, lb] = CHIPS[c.k];
    w.dataset.k = c.k; w.dataset.key = chipKey(c);
    (w.children[0] as HTMLElement).dataset.icon = ic;
    const s = chipText(w);
    if (c.text) { delete s.dataset.i18n; s.textContent = c.text; } else s.dataset.i18n = lb;
    ui.mount(w);
  }
  /** 札の入れ替えの待ち（1 つの文は少なくとも 1 拍出し、その間に来た文は最後の 1 つにまとめる。モックの swapChip） */
  const chipQ = new WeakMap<HTMLElement, { at: number; next: ChipSpec | null; t: ReturnType<typeof setTimeout> | 0; sw: number; wa: (Promise<unknown> & { stop?(): void }) | null }>();
  const qOf = (w: HTMLElement) => { let q = chipQ.get(w); if (!q) chipQ.set(w, q = { at: 0, next: null, t: 0, sw: 0, wa: null }); return q; };
  function unq(w: HTMLElement) { const q = qOf(w); if (q.t) clearTimeout(q.t); q.t = 0; q.next = null; }
  /** 札は残し、文とアイコンだけ入れ替える。幅はばねで合わせる（モックの flush） */
  function flush(w: HTMLElement, instant = false) {
    const q = qOf(w), c = q.next; q.next = null;
    if (!c || w.dataset.key === chipKey(c)) return;
    const id = ++q.sw;
    q.at = performance.now();
    q.wa?.stop?.(); q.wa = null;
    const parts = () => [w.children[0] as HTMLElement, chipText(w)];
    if (instant || w.hidden) { fillChip(w, c); w.style.width = ''; fitTip(w); return; }
    const w0 = w.offsetWidth;
    void ui.fade(parts(), { opacity: 0 }, '--dur-fast').then(() => {
      if (q.sw !== id) return;
      if (w.matches(':hover')) ui.hideTip();
      fillChip(w, c);
      const els = parts();
      ui.animate(els, { opacity: 0 }, { duration: 0 });
      w.style.width = ''; const w1 = w.offsetWidth;
      if (w0 !== w1 && !ui.reduce) {
        ui.animate(w, { width: w0 }, { duration: 0 });
        q.wa = ui.move(w, { width: w1 }, 'morph');
        void q.wa.then(() => { if (q.sw === id) { w.style.width = ''; fitTip(w); } });
      }
      ui.fade(els, { opacity: 1 }, '--dur-base');
      fitTip(w);
    });
  }
  function swapChip(w: HTMLElement, c: ChipSpec, instant: boolean) {
    const q = qOf(w);
    if (w.dataset.key === chipKey(c) && !q.next) { fitTip(w); return; }
    q.next = c;
    if (instant) { unq(w); q.next = c; flush(w, true); return; }
    if (q.t) return;
    const left = q.at + ui.sec('--dur-beat') * 1000 - performance.now();
    if (left > 0) { q.t = setTimeout(() => { q.t = 0; flush(w); }, left); return; }
    flush(w);
  }
  function paintWhere(instant = false) {
    const spec = chipSpec(), kind = spec?.k ?? null, w = whereEl();
    const other = $(S.panel ? '[data-where]' : '[data-where-p]');
    if (!other.hidden) { shown.set(other, false); other.hidden = true; delete other.dataset.k; delete other.dataset.key; unq(other); }
    const tm = w.querySelector<HTMLElement>('.tm')!;
    if (!spec) {
      delete w.dataset.k; delete w.dataset.key; unq(w);
      if (shown.get(w) ?? !w.hidden) { shown.set(w, false); if (instant) w.hidden = true; else void ui.hide(w).then(() => { if (shown.get(w) === false) w.hidden = true; sync(); }); }
      sync(instant);
      return;
    }
    const was = !!w.dataset.k && !w.hidden;
    if (!was) {
      // 札が出るとき：中身をすぐ入れてから出す
      unq(w); fillChip(w, spec); qOf(w).at = performance.now();
    } else if (EDGE.has(w.dataset.k as Chip) || EDGE.has(kind!)) {
      // 作業の区切り（止めました・人の番へ移る・戻る）は、今までどおり札ごと替える
      if (w.dataset.key !== chipKey(spec)) { unq(w); fillChip(w, spec); qOf(w).at = performance.now(); if (!instant) ui.bulge(w, 1.06); }
    } else swapChip(w, spec, instant);
    setTm(tm, tmOf(kind), instant);
    if (!(shown.get(w) ?? !w.hidden)) {
      shown.set(w, true);
      if (instant) w.hidden = false; else void ui.show(w);
    }
    if (!was) requestAnimationFrame(() => fitTip(w));
    sync(instant);
  }
  function setWhere(kind: OperatingWhere) {
    S.where = kind;
    paintWhere();
  }

  // ---------- 吹き出しの ■・［続ける］（作業中は ■、止めた後は［続ける］） ----------
  function bslotKinds(): string[] {
    if (busy() || S.borrow) return ['stop'];
    return S.stopped ? ['go'] : [];
  }
  /** ボタンの入れ物（モックの setSlot。ボタンは作り直さず、出し入れと並べ替えだけをする） */
  function setBtns(box: HTMLElement, kinds: string[], els: Record<string, HTMLElement>, instant = false) {
    const key = kinds.join(',');
    if (box.dataset.kinds === key) return;
    box.dataset.kinds = key;
    if (!box.offsetParent) instant = true; // 見えていない入れ物は測れないので、すぐ替える
    const sr = box.getBoundingClientRect(), w0 = box.offsetWidth;
    const cur = Object.keys(els).filter((k) => !els[k].hidden && !els[k].dataset.out);
    const first = new Map(cur.map((k) => [k, els[k].getBoundingClientRect()]));
    const reset = (e: HTMLElement) => { delete e.dataset.out; e.style.position = ''; e.style.right = ''; e.style.top = ''; };
    for (const k of cur) {
      if (kinds.includes(k)) continue;
      const e = els[k];
      if (instant) { e.hidden = true; continue; }
      const r = first.get(k)!, token = String(performance.now());
      e.dataset.out = token;
      Object.assign(e.style, { position: 'absolute', right: `${sr.right - r.right}px`, top: `${r.top - sr.top}px` });
      ui.move(e, { opacity: 0, scale: 0.6 }, 'press', '--dur-fast').then(() => { if (e.dataset.out !== token) return; reset(e); e.hidden = true; });
    }
    for (const k of kinds) { const e = els[k]; if (e.dataset.out) reset(e); e.hidden = false; box.append(e); }
    ui.hideTip();
    if (instant) { kinds.forEach((k) => ui.animate(els[k], { opacity: 1, scale: 1, x: 0 }, { duration: 0 })); return; }
    const w1 = box.offsetWidth;
    for (const k of kinds) {
      const e = els[k], a = first.get(k);
      if (a) {
        const dx = a.right - e.getBoundingClientRect().right;
        if (dx) { ui.animate(e, { x: dx }, { duration: 0 }); ui.move(e, { x: 0 }, 'slide'); }
      } else {
        ui.animate(e, ui.reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6 }, { duration: 0 });
        ui.move(e, { opacity: 1, scale: 1 }, 'pop', '--dur-base');
      }
    }
    if (w0 !== w1 && !ui.reduce) { ui.animate(box, { width: w0 }, { duration: 0 }); ui.move(box, { width: w1 }, 'morph').then(() => { box.style.width = ''; }); }
  }

  // ---------- 足した頼みの「次の区切りで渡します」 ----------
  function paintSteer(instant = false) {
    const on = S.steers.size > 0;
    presence(bsteer, on, instant);
    presence(psteer, on, instant);
    sync(instant);
  }

  /** 状態が変わったときに、札・ボタン・吹き出しをまとめて合わせる */
  function paint(instant = false) {
    paintWhere(instant);
    setBtns(bslot, bslotKinds(), bslotBtns, instant || S.panel);
    slotForInput(instant);
    capEl().toggleAttribute('data-dim', S.stopped && S.cap?.who !== 'human');
    sync(instant);
  }

  // ---------- 頼みに付けた絵（承認済みモック 05-annotation） ----------
  // 頼みの行（パネル）と人の頼みの字幕（吹き出し）の左に、その頼みで送った絵の縮み絵を出す。次の頼みを送ると替わり、
  // 線の無い頼みなら出さない（05-2）。押すとコンテンツの窓に出し直す（05-1 の B）。3 枚以上は 1 枚目と「+N」で、押すと一覧
  const THUMBS_SHOWN = 2; // 2 枚までは並べる（モックの MAX_THUMBS。形の決まり）
  const fill = (k: string, v: Record<string, string | number>) => Object.entries(v).reduce((s, [a, b]) => s.replace(`{${a}}`, String(b)), t(k));
  let sentPics: SentPicture[] = [];
  const ratt = $('[data-ratt]'), batt = $('[data-batt]'), patt = $('[data-patt]');
  const openSent = (p: SentPicture) => { ui.sfx('tick'); call(bridge.invoke('content:openSent', { path: p.path, name: p.name })); };
  /** 縮み絵。画像以外（星へドロップしたファイル・選択したテキスト）は種類のアイコンの札 */
  const sentKind = (p: SentPicture) => p.kind ?? 'annotation';
  function thumbEl(p: SentPicture, tag: 'button' | 'span') {
    const el = document.createElement(tag);
    el.className = 'att';
    el.dataset.kind = sentKind(p);
    if (p.thumb) {
      const img = new Image();
      img.className = 'pic'; img.alt = ''; img.src = p.thumb;
      el.append(img);
    } else {
      el.innerHTML = ui.icon(p.kind === 'text' ? 'paste' : p.kind === 'image' ? 'image' : 'doc');
    }
    if (el instanceof HTMLButtonElement) {
      el.type = 'button';
      el.setAttribute('aria-label', fill('att.open', { name: p.name }));
      el.dataset.tip = ''; el.dataset.press = ''; el.dataset.pressScale = '--press-chip';
      el.addEventListener('click', (e) => { e.stopPropagation(); openSent(p); });
    }
    return el;
  }
  function setAtts(box: HTMLElement, list: SentPicture[], instant = false) {
    const key = list.map((p) => p.path).join('|');
    const b = box as HTMLElement & { __key?: string };
    if (b.__key === key) return;
    b.__key = key;
    if (!list.length) {
      if (!box.firstChild) return;
      if (instant) { box.replaceChildren(); return; }
      void ui.fade(box, { opacity: 0 }, '--dur-fast').then(() => { if (b.__key === '') { box.replaceChildren(); box.style.opacity = ''; } });
      return;
    }
    const many = list.length > THUMBS_SHOWN;
    const els: HTMLElement[] = (many ? list.slice(0, 1) : list).map((p) => thumbEl(p, 'button'));
    if (many) {
      const more = document.createElement('button');
      more.type = 'button'; more.className = 'att-more'; more.textContent = fill('att.more.n', { n: list.length - 1 });
      more.setAttribute('aria-label', fill('att.more', { n: list.length }));
      more.dataset.tip = ''; more.dataset.press = ''; more.dataset.pressScale = '--press-chip';
      more.addEventListener('click', (e) => { e.stopPropagation(); openList(list, more); });
      els.push(more);
    }
    box.replaceChildren(...els); box.style.opacity = '';
    ui.mount(box);
    if (instant) return;
    els.forEach((c) => { ui.animate(c, ui.reduce ? { opacity: 0 } : { opacity: 0, scale: 0.8 }, { duration: 0 }); ui.move(c, { opacity: 1, scale: 1 }, 'pop', '--dur-base'); });
  }
  /** 字幕の縮み絵は人の頼みの字幕のときだけ（AI の字幕に替わったら下げる。パネルでは頼みの行へ移る） */
  const paintBatt = () => { const list = S.cap?.who === 'human' ? sentPics : []; setAtts(batt, list); setAtts(patt, list); };
  // 添付の一覧（Pleiad の web/attachment-list.mjs の動き：押した所の近くに浮かせ、Esc・外を押すと閉じ、閉じたら押したボタンへ焦点を戻す）
  let list: { el: HTMLElement; anchor: HTMLElement } | null = null;
  function closeList() {
    if (!list) return false;
    const { el, anchor } = list;
    list = null;
    const back = el.contains(document.activeElement);
    void ui.fade(el, { opacity: 0 }, '--dur-fast').then(() => el.remove());
    if (back && anchor.isConnected) anchor.focus({ preventScroll: true });
    return true;
  }
  function openList(pics: SentPicture[], anchor: HTMLElement) {
    closeList();
    ui.sfx('tick');
    const el = document.createElement('div');
    el.className = 'att-list'; el.setAttribute('role', 'dialog');
    const title = fill('att.count', { n: pics.length });
    el.setAttribute('aria-label', title);
    const head = document.createElement('header');
    const ttl = document.createElement('span'); ttl.className = 'ttl'; ttl.textContent = title;
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'ui-btn'; x.dataset.size = 'sm'; x.dataset.icon = 'close'; x.dataset.kbd = 'kbd.esc'; x.dataset.tip = '';
    x.setAttribute('aria-label', t('btn.close'));
    x.addEventListener('click', () => closeList());
    head.append(ttl, x);
    el.append(head, ...pics.map((p) => {
      const row = document.createElement('button');
      row.type = 'button'; row.className = 'row';
      row.setAttribute('aria-label', fill('att.open', { name: p.name }));
      const tx = document.createElement('span'); tx.className = 'tx';
      const nm = document.createElement('b'); nm.textContent = p.name;
      const kind = sentKind(p);
      const sub = document.createElement('span');
      sub.textContent = kind === 'annotation'
        ? (p.comments ? fill('att.comments', { n: p.comments }) : t('att.lines'))
        : t(`att.kind.${kind}`);
      tx.append(nm, sub);
      row.append(thumbEl(p, 'span'), tx);
      row.addEventListener('click', () => { closeList(); openSent(p); });
      return row;
    }));
    shell.append(el);
    ui.mount(el);
    // 押した数の上に出し（入らなければ下）、右端をパネル・吹き出しの右端に揃える（モックの .mbg.ls）。左右は窓の中に収める
    const r = anchor.getBoundingClientRect(), gap = ui.num('--sp-2');
    // 右へ開いているときは左端をそろえる（承認済み 2026-12-18 の開く向きの反転）
    const box = (anchor.closest('.panel, .bubble') ?? anchor).getBoundingClientRect();
    const edge = lay?.dir.x === 'right' ? box.left : box.right - el.offsetWidth;
    const left = Math.max(gap, Math.min(edge, innerWidth - el.offsetWidth - gap));
    const top = r.top - gap - el.offsetHeight >= gap ? r.top - gap - el.offsetHeight : r.bottom + gap;
    el.style.left = `${left}px`; el.style.top = `${top}px`; // design-ignore: 押した所から測った位置
    ui.animate(el, ui.reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96 }, { duration: 0 });
    ui.move(el, { opacity: 1, scale: 1 }, 'pop', '--dur-base');
    el.querySelector<HTMLElement>('.row')?.focus({ preventScroll: true });
    list = { el, anchor };
  }
  const onListOut = (e: PointerEvent) => { if (list && !list.el.contains(e.target as Node) && !list.anchor.contains(e.target as Node)) closeList(); };
  addEventListener('pointerdown', onListOut, true);

  // ---------- 星へドロップした添付（承認済み 2026-12-19。temporary/mockups/star-drop.html の ToBe-A） ----------
  // 星へ落としたファイル・画像・選択したテキストは本体（src/main/attach）が持つ。送るまでは惑星として星の周りを回り、
  // 送ると used に移る。used の惑星は返事を片付けるまで（星だけなら字幕が消えるまで、パネルなら次の頼みまで）回り、
  // 片付けたときに（字幕が消える・次の頼みを送る）1 つずつ順に星へ吸い込まれて消える。
  const orbHome = orbit.parentElement!; // 星の四角（.res-a）。パネルを開くと orbit を .charwrap へ移す
  let attState: AttachState = { pending: [], used: [] };
  const attPreviews = new Map<string, string>(); // ドロップした画像の縮み絵（object URL。id → URL）
  const orbitPlanets = new Map<string, HTMLElement>();
  let orbitPhase = 0, orbitLast = 0, orbitPaused = false, orbitRaf = 0;
  let dropHot: 'orb' | 'panel' | null = null;
  let dragOn = false; // OS から引いてきている間（ウィンドウにクリックを受けさせる）
  const newId = () => (typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const isImageName = (name: string) => /\.(png|jpe?g|gif|webp)$/i.test(name);
  const kindIcon = (kind: AttachItem['kind']) => (kind === 'text' ? 'paste' : kind === 'image' ? 'image' : 'doc');
  const itemFace = (item: AttachItem): string => {
    const src = item.kind === 'image' ? (attPreviews.get(item.id) ?? item.thumb) : undefined;
    return src ? `<img alt="" src="${src}">` : ui.icon(kindIcon(item.kind));
  };
  const orbitList = (): { item: AttachItem; used: boolean }[] => [
    ...attState.pending.map((item) => ({ item, used: false })),
    ...attState.used.map((item) => ({ item, used: true })),
  ];
  function orbitPlace() {
    const liveEls = [...orbitPlanets.values()].filter((el) => el.dataset.live !== '0');
    if (!liveEls.length) return;
    // パネルを開いている間は、閉じたときの軌道を星の絵に合わせて同じ比率で大きくする（星が人に頼む欄で縮むと基準も縮む）
    const base = S.panel
      ? ui.num(panel.classList.contains('has-ask') ? '--sz-orbit-panel-xs' : '--sz-orbit-panel')
      : ui.num('--sz-orb');
    const rx = base * ORBIT.rx, ry = base * ORBIT.ry;
    liveEls.forEach((el, i) => {
      const p = orbitPoint(orbitAngle(i, liveEls.length, orbitPhase), rx, ry);
      el.style.transform = `translate(${p.x.toFixed(2)}px, ${p.y.toFixed(2)}px) scale(${p.scale.toFixed(3)})`;
      // 奥（上半分）は星の後ろ（z 1）、手前（下半分）は星の前（z 4）。星は星の四角・パネルの星とも z 2〜3
      el.style.zIndex = p.depth < 0.5 ? '1' : '4';
      el.style.opacity = p.opacity.toFixed(3);
    });
  }
  function orbitTick(now: number) {
    orbitRaf = 0;
    const liveEls = [...orbitPlanets.values()].filter((el) => el.dataset.live !== '0');
    if (!liveEls.length) { orbitLast = 0; return; }
    const dt = Math.min(0.05, (now - (orbitLast || now)) / 1000);
    orbitLast = now;
    if (!orbitPaused) orbitPhase += (dt * Math.PI * 2) / ui.sec(liveEls.length > 1 ? '--dur-orbit-many' : '--dur-orbit-one');
    orbitPlace();
    orbitRaf = requestAnimationFrame(orbitTick);
  }
  const orbitKick = () => { if (!orbitRaf) { orbitLast = 0; orbitRaf = requestAnimationFrame(orbitTick); } };
  const removeAtt = (id: string) => { call(bridge.invoke('attach:remove', { id })); };
  function makePlanet(item: AttachItem, used: boolean): HTMLElement {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'planet';
    el.dataset.id = item.id;
    el.dataset.kind = item.kind;
    if (used) el.dataset.used = '';
    el.setAttribute('aria-label', used ? item.name : fill('att.remove', { name: item.name }));
    el.innerHTML = `<span class="pbody"><span class="pface">${itemFace(item)}</span></span><span class="px" aria-hidden="true">${ui.icon('close')}</span><span class="ptip"></span>`;
    el.querySelector('.ptip')!.textContent = item.name;
    /** 名前の札が窓の端（右）で切れないよう、はみ出す分だけ左へずらす */
    const placeTip = () => {
      const tip = el.querySelector<HTMLElement>('.ptip');
      if (!tip) return;
      const t = tip.getBoundingClientRect(), pad = ui.num('--sp-1');
      let dx = 0;
      if (t.right > innerWidth - pad) dx = innerWidth - pad - t.right;
      if (t.left + dx < pad) dx = pad - t.left;
      tip.style.marginLeft = dx ? `${dx}px` : '';
    };
    el.addEventListener('pointerenter', () => { orbitPaused = true; requestAnimationFrame(placeTip); });
    el.addEventListener('pointerleave', () => { orbitPaused = false; });
    el.addEventListener('focus', () => { orbitPaused = true; requestAnimationFrame(placeTip); });
    el.addEventListener('blur', () => { orbitPaused = false; });
    el.addEventListener('click', (e) => { e.stopPropagation(); if (!used) removeAtt(item.id); });
    const body = el.querySelector<HTMLElement>('.pbody')!;
    if (!ui.reduce) {
      ui.animate(body, { opacity: 0, scale: 0.3 }, { duration: 0 });
      ui.move(body, { opacity: 1, scale: 1 }, 'pop', '--dur-base');
    }
    return el;
  }
  function paintOrbit() {
    const list = orbitList();
    const ids = new Set(list.map((x) => x.item.id));
    let gone = 0;
    for (const [id, el] of [...orbitPlanets]) {
      if (ids.has(id)) continue;
      orbitPlanets.delete(id);
      el.dataset.live = '0';
      el.style.pointerEvents = 'none';
      if (ui.reduce) { el.remove(); continue; }
      // 星の中心へ吸い込まれて消える。複数なら 1 つずつ順に（待っている間はその場で止まる）
      const drop = () => {
        void ui.animate(el, { x: 0, y: 0, scale: 0.2, opacity: 0 }, { duration: ui.sec('--dur-orbit-in'), ease: [0.45, 0, 0.8, 0] }).then(() => {
          el.remove();
          if (!orbitPlanets.size && !orbitItems.childElementCount) orbit.hidden = true;
        });
      };
      const wait = gone++ * ui.sec('--dur-orbit-stagger') * 1000;
      if (wait > 0) setTimeout(drop, wait); else drop();
    }
    for (const { item, used } of list) {
      const el = orbitPlanets.get(item.id);
      if (el) {
        if (used && !el.hasAttribute('data-used')) {
          el.setAttribute('data-used', '');
          el.setAttribute('aria-label', item.name);
        }
        continue;
      }
      const planet = makePlanet(item, used);
      orbitPlanets.set(item.id, planet);
      orbitItems.append(planet);
    }
    const any = orbitPlanets.size > 0;
    orbit.classList.toggle('has-items', any);
    if (any) { orbit.hidden = false; orbitKick(); orbitPlace(); }
    else if (!orbitItems.childElementCount) orbit.hidden = true;
  }
  function paintPend() {
    const items = attState.pending;
    if (!items.length) {
      pend.hidden = true;
      if (pend.firstElementChild) pend.replaceChildren();
      return;
    }
    pend.hidden = false;
    pend.replaceChildren(...items.map((item) => {
      const chip = document.createElement('span');
      chip.className = 'pchip';
      chip.dataset.kind = item.kind;
      chip.innerHTML = `<span class="pf">${itemFace(item)}</span><span class="nm"></span><button type="button" class="px">${ui.icon('close')}</button>`;
      chip.querySelector('.nm')!.textContent = item.name;
      const x = chip.querySelector<HTMLButtonElement>('.px')!;
      x.setAttribute('aria-label', fill('att.remove', { name: item.name }));
      x.addEventListener('click', () => removeAtt(item.id));
      return chip;
    }));
  }
  function setAttState(next: AttachState) {
    attState = next;
    paintOrbit();
    paintPend();
  }
  function showAttachRejected(list: AttachRejection[]) {
    const first = list[0];
    if (!first || S.off) return;
    const mb = Math.round(ATTACH_FILE_BYTES / (1024 * 1024));
    const msg = first.reason === 'tooMany' ? fill('att.error.tooMany', { n: ATTACH_ITEM_LIMIT })
      : first.reason === 'tooLarge' ? fill('att.error.tooLarge', { name: first.name, mb })
      : fill('att.error.unreadable', { name: first.name });
    showCap(msg, 'ai');
    clearLater();
  }
  async function addAttachments(req: AttachAddReq, previewIds: string[]) {
    try {
      const res = await bridge.invoke('attach:add', req);
      if (res.rejected.length) showAttachRejected(res.rejected);
      if (res.items.length === 1) live.textContent = fill('att.added', { name: res.items[0].name });
      else if (res.items.length > 1) live.textContent = fill('att.count', { n: res.items.length });
      for (const id of previewIds) {
        if (res.items.some((it) => it.id === id)) continue;
        const url = attPreviews.get(id);
        if (url) { URL.revokeObjectURL(url); attPreviews.delete(id); }
      }
    } catch { /* 本体へ渡せなかった */ }
  }
  async function handleDrop(dt: DataTransfer | null) {
    if (!dt) return;
    const files = [...dt.files];
    if (files.length) {
      const req: AttachAddReq = { files: [], texts: [] };
      const previewIds: string[] = [];
      for (const f of files) {
        const path = bridge.pathForFile(f);
        if (!path) continue;
        const id = newId();
        req.files.push({ id, path });
        if (isImageName(f.name)) { attPreviews.set(id, URL.createObjectURL(f)); previewIds.push(id); }
      }
      if (req.files.length) await addAttachments(req, previewIds);
      return;
    }
    const text = dt.getData('text/plain');
    if (text && text.trim()) await addAttachments({ files: [], texts: [{ id: newId(), text }] }, []);
  }
  /** 入力欄へ文字を落としたときは、星への添付にせず普通に打ち込む（ブラウザーの既定の動きに任せる） */
  const isInputTextDrop = (e: DragEvent) => {
    const dt = e.dataTransfer;
    if (!dt) return false;
    const types = [...dt.types];
    if (types.includes('Files') || !types.includes('text/plain')) return false;
    return !!(e.target as Element | null)?.closest?.('[data-inp]');
  };
  function dropTarget(e: DragEvent): 'orb' | 'panel' | null {
    const dt = e.dataTransfer;
    if (!dt) return null;
    const types = [...dt.types];
    if (!types.includes('Files') && !types.includes('text/plain')) return null;
    if (S.panel) {
      const r = panel.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom ? 'panel' : null;
    }
    if (lay?.hidden) return null;
    const r = orb.getBoundingClientRect();
    return Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) <= ATTACH_DROP_RADIUS ? 'orb' : null;
  }
  function setDropHot(kind: 'orb' | 'panel' | null) {
    if (kind === dropHot) return;
    dropHot = kind;
    orbit.classList.toggle('hot', kind === 'orb');
    if (kind) shell.dataset.drop = kind; else delete shell.dataset.drop;
    if (kind === 'orb') ui.bulge(orb, 1.06);
  }
  const onDragOver = (e: DragEvent) => {
    if (isInputTextDrop(e)) { setDropHot(null); return; }
    const tgt = dropTarget(e);
    if (!tgt) { setDropHot(null); return; }
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    if (!dragOn) { dragOn = true; setHit(true); }
    setDropHot(tgt);
  };
  const onDragLeave = (e: DragEvent) => {
    if (e.relatedTarget) return;
    setDropHot(null);
    if (dragOn) { dragOn = false; setHit(false); }
  };
  const onDrop = (e: DragEvent) => {
    if (isInputTextDrop(e)) { setDropHot(null); return; }
    e.preventDefault();
    const tgt = dropTarget(e);
    setDropHot(null);
    if (dragOn) { dragOn = false; setHit(false); }
    // macOS は本体がドラッグを見張ってドロップを受ける（ここで二重に添付しない）
    if (tgt && bridge.platform !== 'darwin') void handleDrop(e.dataTransfer);
  };
  const onDragEnd = () => {
    setDropHot(null);
    if (dragOn) { dragOn = false; setHit(false); }
  };
  addEventListener('dragover', onDragOver);
  addEventListener('dragleave', onDragLeave);
  addEventListener('drop', onDrop);
  addEventListener('dragend', onDragEnd);

  // ---------- 字幕 ----------
  // 直前の 1 往復（人の頼みと AI の返事の全文）。パネルでは次の頼みまで残し、星だけのときは読む時間の後に消す
  const last = { req: '', reply: '' };
  let voiceNotice: { key: string; text: string } | null = null;
  const LONG = 80; // これより長い返事は、パネルの欄で左寄せにして読みやすくする
  function setReq(text: string) {
    reqEl.textContent = text; reqEl.hidden = !text;
    setAtts(ratt, text ? sentPics : []);
    if (text.length + last.reply.length > LONG) log.dataset.long = ''; else delete log.dataset.long;
  }
  function cancelClear() { if (S.clearT) { clearTimeout(S.clearT); S.clearT = 0; } }
  function clearCap(release = true) {
    cancelClear(); S.cap = null; voiceNotice = null;
    paintBatt();
    setReq('');
    // 返事を片付けた：送った添付の惑星を星へ戻す（新しい頼みの始めに前の字幕を下げるときは、その頼みの惑星を残すので呼ばない）
    if (release && attState.used.length) call(bridge.invoke('attach:release', undefined));
    const c = capEl();
    c.removeAttribute('data-live');
    return c.textContent ? ui.clearCaption(c).then(() => sync()) : Promise.resolve();
  }
  /** 待機に戻ってから字幕を消す。パネルの返事は次の頼みまで残す。星だけのときの返事は読む時間だけ残す */
  function clearLater() {
    cancelClear();
    const reply = S.cap?.who === 'ai';
    // パネルでは、返事と、止めた後の字幕（返事の前に止めたときは頼み）を次の頼みまで残す
    if (S.panel && (reply || S.stopped)) return;
    const ms = reply
      ? Math.min(ui.sec('--dur-read-max'), ui.sec('--dur-read') + S.cap!.text.length * ui.sec('--dur-read-ch')) * 1000
      : ui.sec('--dur-beat') * 2 * 1000; // モックの idle の前の間
    S.clearT = setTimeout(() => {
      S.clearT = 0;
      if (busy() || S.view === 'listening' || (S.panel && (S.cap?.who === 'ai' || S.stopped)) || bubble.matches(':hover')) return;
      // 止めた後は、字幕が消える時間で吹き出しごと閉じる（札・［続ける］も）。パネルを開けば、また出る
      if (S.stopped && !S.panel) S.hidBub = true;
      void clearCap();
      sync();
    }, ms);
  }
  function showCap(text: string, who: 'ai' | 'human', all = true) {
    cancelClear(); voiceNotice = null;
    const el = capEl(); el.style.opacity = '';
    S.hidBub = false; el.removeAttribute('data-live');
    // 止めた後の字幕は薄く残す（語の明るさの行き先を --c-ink-3 にする。orb.css の [data-dim]）
    el.toggleAttribute('data-dim', S.stopped && who !== 'human');
    const h = ui.caption(el, text, { who }) as Caption;
    if (all) h.all();
    S.cap = { who, text, h, n: h.spans.length };
    if (who === 'human') { last.req = text; last.reply = ''; setReq(''); } else setReq(last.req);
    paintBatt();
    scrollTo(0);
    sync();
    return h;
  }
  /** 返事が終わったら、区切りごとの字幕を返事の全文に替えて残す（読み返せるように） */
  function settle() {
    if (S.stopped) { capEl().toggleAttribute('data-dim', S.cap?.who !== 'human'); clearLater(); return; }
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
  /** 聞き取りの途中：聞こえた語はすぐ見せる。前に出した語はそのまま、新しい語だけ下から短く浮かせる。
   *  浮かせる分（--sz-rise）は字幕の中に取ってある（orb.css の [data-live]）。取っていないと、浮いている語が
   *  「下に続きがある」（.ui-scroll の data-more）と測られ、1 行の字幕が下端のフェードで丸ごと見えなくなる */
  function liveCap(text: string) {
    cancelClear(); voiceNotice = null;
    // 話している頼みの絵はまだ送っていない。前の頼みの縮み絵は下げる（送ると content:sent で替わる）
    sentPics = [];
    last.req = text; last.reply = ''; setReq(''); paintBatt();
    const el = capEl(); el.style.opacity = '';
    S.hidBub = false; el.removeAttribute('data-dim'); el.setAttribute('data-live', '');
    const prev = S.cap?.who === 'human' && text.startsWith(S.cap.text.slice(0, 1)) ? S.cap.n : 0;
    const h = ui.caption(el, text, { who: 'human', live: true }) as Caption;
    h.spans.forEach((s, i) => {
      el.append(s); s.style.setProperty('--on', '1');
      // 新しい語は透明から始めない（出始めから読める）。動かすのは位置だけ（ばねは parts.js の caption().push と同じ pop）
      if (i >= prev) ui.move(s, { y: [ui.num('--sz-rise'), 0] }, 'pop');
    });
    S.cap = { who: 'human', text, h, n: h.spans.length };
    sync();
  }

  // ---------- 入力欄の送る・止める・続ける（モックの slotKinds） ----------
  // 作業中は ■。打てば ■ と ↑ を並べる（送っても止めず、次の区切りで渡す）。止めた後は［続ける］、打てば ↑。
  function slotKinds(): string[] {
    const typed = !!inp.value.trim();
    // ロボットの確認を頼んでいる間は、［終わった］を ■ の左に置く（04 のパネル）
    const done = S.ask?.kind === 'handoff' ? ['done'] : [];
    if (busy() || S.borrow) return [...done, ...(typed ? ['stop', 'send'] : ['stop'])];
    if (S.stopped) return typed ? ['send'] : ['go'];
    return typed ? ['send'] : [];
  }
  function slotForInput(instant = false) {
    syncDraft();
    setBtns(slot, slotKinds(), slotBtns, instant);
    const ph = S.view === 'listening' ? 'composer.ph.listening' : S.stopped ? 'composer.ph.stopped' : 'composer.ph';
    if (inp.dataset.i18nPh !== ph) { inp.dataset.i18nPh = ph; A.i18n.apply(comp); }
  }

  // ---------- 状態の見た目 ----------
  function viewOf(): CharacterState {
    if (S.off || S.base === 'off' || S.restarting) return 'off';
    if (S.base === 'on' || S.base === 'muted') return S.muted ? 'muted' : 'on';
    return S.base;
  }
  /** 作業中はキャラの札を「止める（Ctrl Alt Esc）」に替える。星は作業中も「Albireo を開く」（押すと開く。止めない） */
  function setBusyLabels(b: boolean) {
    if (S.busyLabel === b) return;
    S.busyLabel = b;
    if (b) { charEl.dataset.i18nLabel = 'btn.stop'; charEl.dataset.kbd = 'kbd.stop'; }
    else { charEl.dataset.i18nLabel = S.off ? 'char.wake' : 'char.sleep'; delete charEl.dataset.kbd; }
    A.i18n.apply(root);
    if (charEl.matches(':hover')) ui.showTip(charEl, true);
  }
  /** 止めた状態を抜ける（作業がまた始まった・休ませた）。字幕の薄さも戻す */
  function leaveStopped() {
    if (!S.stopped) return;
    S.stopped = false; S.frozen = 0;
    capEl().removeAttribute('data-dim');
  }
  function render() {
    const m = viewOf(), prev = S.view;
    S.view = m;
    // 経過時間：作業の始めから数える。止めた後に続けた（［続ける］・言い直し）ときは、止まった時間から続ける
    if (BUSY.has(m) && !BUSY.has(prev)) {
      if (S.stopped) { S.t0 = Date.now() - S.frozen * SECOND; leaveStopped(); }
      else if (!S.t0) S.t0 = Date.now();
    }
    if (!BUSY.has(m) && !S.stopped) S.t0 = 0;
    if (m === prev) { paint(); return; }
    look();
    paint();
    say('status.' + m);
    setBusyLabels(BUSY.has(m));
    if (m !== 'listening') { chs.forEach((c) => c.setMic(0)); mic.style.setProperty('--lv', '0'); if (prev === 'listening') wv.set(0); }
    if (m !== 'speaking') { chs.forEach((c) => c.setLevel(0)); if (prev === 'speaking') wv.set(0); }
    if (STATE_SFX[m]) ui.sfx(STATE_SFX[m]);
    else if (m === 'speaking' && prev === 'operating') ui.sfx('done');
    // 作業が終わって待機に戻ったら、返事は全文にして残し（パネル）、星だけのときは読む時間の後に消す
    if ((m === 'on' || m === 'muted') && (BUSY.has(prev) || prev === 'listening')) settle();
  }
  /** キャラと入力の縁の光。人に頼んでいる間は「聞いています」の姿で待つ（見た目だけ。S.base は聞く状態にしない。04） */
  function look() {
    const m = S.view, v: CharacterState = S.ask && m === 'operating' ? 'listening' : m;
    chs.forEach((c) => c.setState(v));
    if (v === 'off') sh.set({ gl: 0 });
    else { const s = SHINE[v]; if (s) { sh.set(s); sh.speed(s.sp); } }
  }
  function clearHold() { if (S.holdT) { clearTimeout(S.holdT); S.holdT = 0; } }

  // ---------- 止める（吹き出し・入力欄・知らせの ■、キャラ、Esc） ----------
  /** 止めた後に入る（「止めました」と止まった時間・薄い字幕・［続ける］）。頼みが走っていたか、マウスを借りていたときだけ */
  function enterStopped() {
    if (S.stopped) return;
    S.frozen = S.t0 ? Math.max(0, Math.floor((Date.now() - S.t0) / SECOND)) : 0;
    S.stopped = true; S.hidBub = false;
    S.steers.clear(); paintSteer();
    capEl().toggleAttribute('data-dim', S.cap?.who !== 'human');
  }
  function stopAll() {
    const working = S.running || !!S.borrow;
    clearHold();
    call(bridge.invoke('agent:stop', undefined));
    call(bridge.invoke('voice:stopSpeaking', undefined));
    call(bridge.invoke('computer:stop', undefined));
    chs.forEach((c) => { c.setLevel(0); c.setMic(0); }); wv.set(0); mic.style.setProperty('--lv', '0');
    endBorrow(true);
    S.where = null; S.act = null;
    // 途中までの作業と最後の字幕は薄く残す。読み上げだけだった（頼みは終わっていた）ときは、今までどおり字幕を消す
    if (working) enterStopped(); else void clearCap();
    S.base = 'on'; render();
    ui.sfx('off');
  }
  /** ［続ける］（Pleiad の再開）。保留の頼みがあれば先に渡し、無ければ「続けてください」で続ける */
  function resume() {
    if (!S.stopped) return;
    ui.sfx('on');
    S.hidBub = false;
    S.act = null; // ［続ける］の直後は「考えています」から
    // 止めた時の字幕（薄く残したもの）は消し、頼みの行は残す（同じ頼みを続けるので。モックの go）
    const req = reqEl.textContent ?? '';
    void clearCap(false); // 同じ頼みを続けるので、その頼みの惑星は残す
    setReq(req);
    bridge.invoke('agent:resume', undefined).then((res) => {
      // 続けるものが無かった（記録が無い）ときは、止めた状態を抜けて待機に戻す
      if (!res && S.stopped && !busy()) { leaveStopped(); S.t0 = 0; paint(); }
    }).catch(() => undefined);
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
      leaveStopped(); S.steers.clear(); paintSteer();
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
    const fromCap = capEl();
    S.panel = open;
    if (open) S.hidBub = false;
    shell.dataset.mode = open ? 'panel' : 'orb';
    // 惑星の軌道を、開いた先の星（パネルの星か、星の四角）へ移す
    if (open) charWrap.append(orbit); else orbHome.insertBefore(orbit, orb);
    orbitPlace(); orbitKick();
    // 字幕と場所の札は、開いた先へ引き継ぐ
    const to = capEl();
    if (S.cap && fromCap.textContent) {
      // 読み上げの途中でも続きを明るくできるよう、字幕を作り直して、明るさだけ写す
      const lit = [...fromCap.querySelectorAll<HTMLElement>('.w')].map((s) => getComputedStyle(s).getPropertyValue('--on'));
      const h = ui.caption(to, S.cap.text, { who: S.cap.who }) as Caption;
      h.spans.forEach((s, i) => s.style.setProperty('--on', lit[i] || '0'));
      S.cap = { ...S.cap, h, n: h.spans.length };
    } else { to.innerHTML = fromCap.innerHTML; to.dataset.who = fromCap.dataset.who || ''; }
    to.toggleAttribute('data-dim', fromCap.hasAttribute('data-dim'));
    fromCap.textContent = ''; fromCap.removeAttribute('data-dim'); fromCap.removeAttribute('data-live');
    // 札と経過時間・ボタン・人に頼む欄は、開いた先で描き直す
    paintAsk(true);
    paint(true);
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
    orb.dataset.i18nLabel = open ? 'orb.close' : 'orb.open';
    A.i18n.apply(root);
    reportHome();
  }

  // ---------- 本物のマウスを借りる知らせ（computer:borrow） ----------
  /**
   * 数えずに、借りた瞬間から出す（承認済み 2026-12-17 の 02）。
   * now：借りている（「マウスを借りています」「動かすと、すぐ返します」）。
   * back：人が動かしたので返した（「マウスを返しました」「手が止まったら、また借ります」）。
   * done：作業の終わりに返した（「マウスを返しました」だけ。少し出してから消える）
   */
  function toastText(kind: 'now' | 'back' | 'done') {
    t1.dataset.i18n = kind === 'now' ? 'toast.borrow' : 'toast.back';
    t2.dataset.i18n = kind === 'now' ? 'toast.borrow.sub' : 'toast.back.sub';
    t2.hidden = kind === 'done';
    A.i18n.apply(toast);
  }
  function endBorrow(now: boolean) {
    S.borrow = null;
    if (S.toastT) { clearTimeout(S.toastT); S.toastT = 0; }
    if (now && !toast.hidden) ui.hide(toast, { y: ui.num('--sz-rise') });
  }
  /** 知らせを出す。出ている間に中身が替わるときは小さく弾ませる（モック 02 の setToast） */
  function presentToast() {
    if (lay?.hidden) unhide();
    if (toast.hidden) ui.show(toast, { y: ui.num('--sz-rise') }); else ui.bulge(toast, 1.03);
  }
  /** phase が null なら知らせを消す（試験・撮影の後始末） */
  function onBorrow(phase: Borrow | null) {
    if (phase === 'borrowing') {
      endBorrow(false);
      S.borrow = 'borrowing';
      toastText('now');
      // 借りるたび（手が止まって借り直すときも）に音を鳴らす。返した知らせが出ていれば、弾ませて中身を替える
      ui.sfx('borrow');
      presentToast();
    } else if (phase === 'yielded') {
      // 人がマウスを動かした。マウスだけ返して、作業は続く（■ は残す）
      endBorrow(false);
      S.borrow = 'yielded';
      toastText('back');
      presentToast();
    } else if (phase === 'returned') {
      endBorrow(false);
      toastText('done');
      presentToast();
      S.toastT = setTimeout(() => { S.toastT = 0; ui.hide(toast, { y: ui.num('--sz-rise') }); }, ui.sec('--dur-beat') * 1.2 * 1000);
    } else {
      endBorrow(true);
    }
    paint();
  }

  // ---------- 触ったとき ----------
  // 星は作業中でも開く（止めるのは吹き出しの ■。モック 04 の ToBe-A）
  orb.addEventListener('click', () => {
    // 引いて動かした後の click は開かない
    if (dragged) { dragged = false; return; }
    void setPanel(true);
  });
  charEl.addEventListener('click', () => { if (busy()) stopAll(); else setOff(!S.off); });
  // 右クリック：トレイと同じメニュー（パネル・設定・マイク・終了）。左クリックの動きは変えない
  const menu = (e: MouseEvent) => { e.preventDefault(); call(bridge.invoke('win:menu', undefined)); };
  orb.addEventListener('contextmenu', menu);
  charEl.addEventListener('contextmenu', menu);
  $('[data-min]').addEventListener('click', () => void setPanel(false));
  // 返事の吹き出し：押すとパネルが開いて返事が残る。載せている間は消さない
  bubble.addEventListener('click', (e) => { if (!S.panel && !(e.target as Element).closest('button, .ask-box')) void setPanel(true); });
  bubble.addEventListener('mouseenter', cancelClear);
  bubble.addEventListener('mouseleave', () => { if (!busy() && S.view !== 'listening' && (S.cap || S.stopped)) clearLater(); });
  $('[data-settings]').addEventListener('click', () => { ui.sfx('tick'); call(bridge.invoke('win:open', { page: 'settings' })); });
  mic.addEventListener('click', () => setMuted(!S.muted));
  slotBtns.stop.addEventListener('click', stopAll);
  bslotBtns.stop.addEventListener('click', stopAll);
  slotBtns.go.addEventListener('click', resume);
  bslotBtns.go.addEventListener('click', resume);
  // ---------- 人に頼む欄（03-login・04-captcha） ----------
  const answerHandoff = () => { if (S.ask?.kind === 'handoff') call(bridge.invoke('computer:answer', { kind: 'handoff' })); };
  bdone.addEventListener('click', answerHandoff);
  slotBtns.done.addEventListener('click', answerHandoff);
  const fields = (f: HTMLFormElement) => [f.querySelector<HTMLInputElement>('[data-lu]')!, f.querySelector<HTMLInputElement>('[data-lp]')!] as const;
  const filled = (f: HTMLFormElement) => { const [u, pw] = fields(f); return !!u.value.trim() && !!pw.value; };
  function syncForms(from?: HTMLFormElement) {
    syncDraft();
    for (const f of forms) {
      if (from && f !== from) { const [u, pw] = fields(f), [fu, fpw] = fields(from); u.value = fu.value; pw.value = fpw.value; }
      f.querySelector('[data-lsave]')!.setAttribute('aria-disabled', String(!filled(f)));
    }
  }
  function clearForms() { for (const f of forms) fields(f)[1].value = ''; syncForms(); }
  for (const f of forms) {
    f.addEventListener('input', () => syncForms(f));
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      if (S.ask?.kind !== 'login' || !filled(f)) return;
      const [u, pw] = fields(f);
      const req = { kind: 'login' as const, user: u.value.trim(), password: pw.value };
      // 値は画面に残さない（保存できなかったときは、ユーザー名だけ残して入れ直してもらう）
      clearForms();
      bridge.invoke('computer:answer', req).then((res) => { if (res.ok) ui.sfx('done'); }).catch(() => undefined);
    });
    f.querySelector('[data-lcancel]')!.addEventListener('click', () => {
      if (S.ask?.kind === 'login') call(bridge.invoke('computer:answer', { kind: 'login', cancel: true }));
    });
  }
  /** 欄の出し入れ（吹き出しかパネルのどちらか。ロボットの確認のパネルは入力欄の［終わった］だけ） */
  function paintAsk(instant = false) {
    const a = S.ask, login = a?.kind === 'login';
    for (const box of [askB, askP]) {
      const here = box === askB ? !S.panel : S.panel;
      const on = !!a && here && (login || box === askB);
      if (box.hidden === on) { box.hidden = !on; if (on && !instant) ui.fade(box, { opacity: [0, 1] }, '--dur-base'); }
      box.querySelector<HTMLElement>('[data-ask-act]')?.toggleAttribute('hidden', a?.kind !== 'handoff');
      box.querySelector<HTMLElement>('[data-lform]')!.hidden = !login;
    }
    bdone.hidden = a?.kind !== 'handoff';
    bubble.classList.toggle('has-ask', login);
    panel.classList.toggle('has-ask', login);
    log.classList.toggle('has-ask', login);
    sync(instant);
    slotForInput(instant);
  }
  function setAsk(ask: ComputerAsk | null) {
    const prev = S.ask;
    S.ask = ask;
    if (ask?.kind === 'handoff') {
      S.hidBub = false;
      if (ask.message) showCap(ask.message, 'ai');
      // 頼みごとに 1 回、窓が出る音（emerge）。吹き出しが出ていれば少しふくらませる（もう一度頼むとき＝まだ通っていない）
      ui.sfx('emerge');
      if (!bubble.hidden && !S.panel) ui.bulge(bubble, 1.03);
    } else if (ask?.kind === 'login') {
      S.hidBub = false;
      const q = t(ask.failed ? 'ask.loginFail' : 'ask.login').replace('{site}', ask.site);
      for (const f of forms) {
        f.querySelector('[data-lq]')!.textContent = q;
        const [u, pw] = fields(f);
        u.value = ask.user ?? (prev?.kind === 'login' && prev.site === ask.site ? u.value : '');
        pw.value = '';
      }
      syncForms();
      // 頼む文は声でも読む（03-4）。字幕は足さない
      S.askSpeech = q;
      call(bridge.invoke('voice:say', { text: q }));
    } else {
      for (const f of forms) fields(f)[0].value = '';
      clearForms();
      S.askSpeech = '';
    }
    paintAsk();
    look();
    paint();
  }
  $('[data-toast-stop]').addEventListener('click', stopAll);
  inp.addEventListener('input', () => slotForInput());
  comp.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = inp.value.trim();
    // 空の Enter は何もしない。プレビューのコメントがあればコメントだけでも送る（Pleiad の送り方と同じ）
    if ((!text && !hasPreviewNotes()) || S.off) return;
    inp.value = '';
    ui.sfx('send');
    // 前の頼みの縮み絵は下げる。この頼みで送った絵は content:sent で届く
    sentPics = [];
    // 作業中なら止めずに足す（本体が次の区切りで AI に渡す。Pleiad の途中送信）。
    // パネルでは足した頼みを上に出し、AI の字幕はそのまま残す（モックの steer）。
    // 前の返事を読み上げているだけ（頼みは終わっている）なら新しい頼みなので、前の返事の字幕を頼みに替える
    if ((busy() && S.view !== 'speaking') || S.running || S.borrow) { last.req = text; setReq(text); }
    else showCap(text, 'human');
    slotForInput();
    S.sending++;
    // content:send は agent:send と同じ。プレビューのコメントと書き込みを足して送る（src/main/content/pleiad-host.ts）
    bridge.invoke('content:send', { text, via: 'text' }).catch(() => undefined).finally(() => { S.sending--; });
  });
  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'm') { e.preventDefault(); if (!S.off) setMuted(!S.muted); return; }
    // 添付の一覧が開いていれば、Esc はそれだけを閉じる（Pleiad の attachment-list と同じ）
    if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && closeList()) { e.preventDefault(); return; }
    if (e.key === 'Escape' && !e.ctrlKey && !e.altKey) {
      // Esc 単独：この窓に焦点があるときだけ（ここに届くのはそのときだけ）。作業中・借りている間は止め、そうでなければ閉じる
      if (busy() || S.borrow) stopAll(); else if (S.panel) void setPanel(false);
    }
  };
  addEventListener('keydown', onKey);

  // ---------- 星・開いた画面を動かす（承認済み 2026-12-18 の ToBe-A） ----------
  // 押してから DRAG_PX 動いたら引くとみなし、本体へ画面の座標を送る（窓ごと動かすのは本体。離すと端・四隅へ吸い付く）
  let grab: null | { kind: 'orb' | 'panel'; el: HTMLElement; sx: number; sy: number; id: number; moved: boolean } = null;
  function grabStart(e: PointerEvent, kind: 'orb' | 'panel', el: HTMLElement) {
    if (e.button !== 0 || grab) return;
    grab = { kind, el, sx: e.screenX, sy: e.screenY, id: e.pointerId, moved: false };
    try { el.setPointerCapture(e.pointerId); } catch { /* 捕まえられなくても窓の中では動きが届く */ }
  }
  function grabMove(e: PointerEvent) {
    const g = grab;
    if (!g || e.pointerId !== g.id) return;
    if (!g.moved) {
      if (Math.hypot(e.screenX - g.sx, e.screenY - g.sy) < (g.kind === 'orb' ? DRAG_PX : HEAD_DRAG_PX)) return;
      g.moved = true;
      g.el.dataset.drag = '';
      ui.hideTip();
      call(bridge.invoke('win:drag', { phase: 'start', kind: g.kind, x: g.sx, y: g.sy }));
    }
    call(bridge.invoke('win:drag', { phase: 'move', kind: g.kind, x: e.screenX, y: e.screenY }));
  }
  function grabEnd(e: PointerEvent) {
    const g = grab;
    if (!g || e.pointerId !== g.id) return;
    grab = null;
    try { g.el.releasePointerCapture(e.pointerId); } catch { /* もう離れている */ }
    if (!g.moved) return;
    delete g.el.dataset.drag;
    if (g.kind === 'orb') dragged = true;
    call(bridge.invoke('win:drag', { phase: 'end', kind: g.kind, x: e.screenX, y: e.screenY }));
  }
  orb.addEventListener('pointerdown', (e) => grabStart(e, 'orb', orb));
  head.addEventListener('pointerdown', (e) => { if (!(e.target as Element).closest('button')) grabStart(e, 'panel', head); });
  for (const el of [orb, head]) {
    el.addEventListener('pointermove', grabMove);
    el.addEventListener('pointerup', grabEnd);
    el.addEventListener('pointercancel', grabEnd);
  }
  // 焦点のある星を矢印キーで動かす（Shift で大きく）
  orb.addEventListener('keydown', (e) => {
    const m = ARROWS[e.key];
    if (!m || S.panel) return;
    e.preventDefault();
    const step = e.shiftKey ? NUDGE_BIG : NUDGE;
    call(bridge.invoke('win:nudge', { dx: m[0] * step, dy: m[1] * step }));
  });
  // ピン留め：押している間は、ほかのアプリを押しても畳まない（Albireo を終えるまで覚える）
  pinBtn.addEventListener('click', () => {
    const on = pinBtn.getAttribute('aria-pressed') !== 'true';
    ui.sfx('tick');
    pinBtn.setAttribute('aria-pressed', String(on));
    call(bridge.invoke('win:pin', { on }));
    if (pinBtn.matches(':hover')) requestAnimationFrame(() => ui.showTip(pinBtn, true));
  });
  // 端のタブ：押すと星が戻る。右クリックはいつものメニュー
  etab.addEventListener('click', () => { ui.sfx('emerge'); unhide(); });
  etab.addEventListener('contextmenu', menu);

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

  // いま見えている部品（HIT）の四角は、本体が聞いてきたときにだけ測って答える（win:partsAsk → win:parts）。
  // 本体は、AI の座標操作が Albireo 自身の見えている UI の上の点なら断る（computer/self-guard.ts）。
  // 変化を見張って送り続けない（動きや字幕の描画ごとに測らない）
  function answerParts(id: number) {
    const rects = [...document.querySelectorAll<HTMLElement>(HIT)].flatMap((el) => {
      const r = el.getBoundingClientRect();
      const css = getComputedStyle(el);
      if (r.width < 1 || r.height < 1 || css.visibility === 'hidden' || css.display === 'none' || Number(css.opacity) === 0) return [];
      return [{ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }];
    });
    call(bridge.invoke('win:parts', { id, rects }));
  }

  // ---------- 本体からの知らせ ----------
  function showVoiceIssue(key: string, percent?: number) {
    if (S.off) return;
    if (key === 'voice.models.ready') {
      if (voiceNotice?.key === 'voice.models.downloading' && S.cap?.who === 'ai' && S.cap.text === voiceNotice.text) void clearCap();
      return;
    }
    const found = t(key);
    const text = (found === key ? t('voice.error') : found).replace('{percent}', String(percent ?? 0));
    const sticky = key.startsWith('voice.models.') || key.startsWith('voice.download.');
    if (voiceNotice?.key === key && S.cap?.who === 'ai' && S.cap.text === text) {
      if (sticky) cancelClear(); else clearLater();
      return;
    }
    showCap(text, 'ai');
    voiceNotice = { key, text };
    if (!sticky) clearLater();
  }
  const offs = [
    bridge.on('voice:issue', ({ key, percent }) => showVoiceIssue(key, percent)),
    bridge.on('app:state', ({ state, where, title }) => {
      // OFF は画面が持つ（キャラを押す）。本体の off はその写しなので見ない
      if (state === 'off' || S.off) return;
      clearHold();
      const next = state === 'muted' ? 'on' : state;
      const apply = () => {
        S.base = next;
        // 道具の title を札の文にする。title の無い道具は前の文を残し、前の文も無ければ場所の決まった文言（01-activity）
        if (next === 'operating') {
          const k = where ?? 'app';
          if (FIXED.has(k)) S.act = { k };
          else if (title) S.act = { k, text: title };
          // 人の番から戻った後は、title の無い道具でも人の番の札を残さない
          else if (!S.act || EDGE.has(S.act.k)) S.act = { k };
        } else if (next === 'thinking') {
          // 人の番から AI に戻った直後は「考えています」（04：［終わった］の後・03：保存・やめるの後）
          if (S.act && EDGE.has(S.act.k)) S.act = null;
        } else S.act = null;
        setWhere(where ?? null); render();
      };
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
      // ログインを頼む文は欄の頭にだけ出す（字幕は足さない。03）
      if (S.askSpeech && text === S.askSpeech) return;
      if (!S.cap || S.cap.who !== 'ai' || S.cap.text !== text) showCap(text, 'ai', false);
      const h = S.cap!.h;
      if (typeof wordIndex === 'number') { for (let i = 0; i <= wordIndex; i++) h.light(i); follow(h.spans[wordIndex]); }
      if (done) h.all();
    }),
    bridge.on('agent:stream', (ev) => {
      // 新しい頼みの始め：経過時間はここから数える（前の返事を読み上げている間に始まると、作業中の見た目のまま続くため）。止めた後の続きは止まった時間から（render）
      if (ev.type === 'start') { S.running = true; S.act = null; if (!S.stopped) S.t0 = Date.now(); }
      if (ev.type === 'end' || ev.type === 'error') S.running = false;
      if (S.off) return;
      // 新しい頼みの始め：前の返事は、この頼みの作業の間に出さない（字幕を消し、待機に戻ったときにも出し直さない）。
      // 頼みの字幕（声の聞き取り・送った文字）はそのまま残す
      if (ev.type === 'start') {
        last.reply = '';
        if (S.cap?.who === 'ai') void clearCap(false); // 前の返事の字幕だけ下げる。惑星は本体が新しい頼みの始めに手放す
      }
      // 人が止めた（■・キャラ・Esc・どこでも効く停止キー）。途中までの返事と最後の字幕を薄く残し、［続ける］を出す
      if (ev.type === 'end' && ev.stopped) {
        if (ev.text) last.reply = ev.text;
        enterStopped();
        if (!S.cap && ev.text) showCap(ev.text, 'ai');
        paint();
        return;
      }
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
    bridge.on('computer:borrow', ({ phase }) => onBorrow(phase)),
    bridge.on('computer:ask', (ask) => setAsk(ask)),
    // 頼みを送った。その頼みで送った絵（無ければ空）で、頼みの行と吹き出しの縮み絵を替える
    bridge.on('content:sent', ({ pictures }) => {
      sentPics = pictures;
      closeList();
      setAtts(ratt, reqEl.hidden ? [] : sentPics);
      paintBatt();
    }),
    // 星へドロップした添付が変わった（ドロップ・外す・送った・頼みが終わった）。惑星とパネルの添付の行を合わせる
    bridge.on('attach:changed', (st) => setAttState(st)),
    // ほかのアプリから引いてきているものが落とせる場所の上にあるか（macOS は本体がドラッグを見張る）
    bridge.on('attach:drag', ({ hot }) => setDropHot(hot)),
    // 本体が受けたドロップで受け取れなかったもの（上限など）
    bridge.on('attach:rejected', (list) => showAttachRejected(list)),
    // 足した頼みの届き方（pending の間だけ「次の区切りで渡します」）
    bridge.on('agent:steer', ({ id, state }) => {
      if (state === 'pending' && !S.off) S.steers.add(id); else S.steers.delete(id);
      paintSteer();
    }),
    bridge.on('win:mainMode', ({ mode }) => void setPanel(mode === 'panel', { fromMain: true })),
    bridge.on('win:layout', (l) => applyLayout(l)),
    bridge.on('win:partsAsk', ({ id }) => answerParts(id)),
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
  bridge.invoke('attach:list', undefined).then((st) => setAttState(st)).catch(() => undefined);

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

  // 経過時間を 1 秒ごとに進める（作業中だけ描き直す）
  const tick = setInterval(() => { if (S.t0 && BUSY.has(S.view)) paintWhere(); }, SECOND);
  // 足した頼みの行の回る輪（更新の確認中と同じ u-spin）
  spinUp(root);

  S.view = '' as CharacterState; // 最初の 1 回は必ず見た目を当てる
  render();
  requestAnimationFrame(reportHome);
  bridge.invoke('win:layout', undefined).then((l) => applyLayout(l)).catch(() => undefined);

  // 試験の入口（smoke.ts が executeJavaScript で呼ぶ）。人の操作の代わりに状態を作って撮る
  (window as unknown as { __albireoMain: unknown }).__albireoMain = {
    S, setOff, setMuted, setPanel, stopAll, onBorrow, setAsk, resume, paint,
    theme: (t: 'dark' | 'light') => { document.documentElement.dataset.theme = t; },
    attach: (st: AttachState) => setAttState(st),
    attachPreview: (id: string, url: string) => { attPreviews.set(id, url); paintOrbit(); paintPend(); },
  };

  // 借りるときの知らせは、星と吹き出しの高いほうの上に出す（吹き出しが 2 行になっても重ねない）
  const ro = new ResizeObserver(() => shell.style.setProperty('--bub-h', `${bubble.offsetHeight}px`));
  ro.observe(bubble);
  const offNotes = startNotesBar(root, mic);

  return () => {
    ro.disconnect();
    offNotes();
    scrolls.forEach((s) => s.off());
    offs.forEach((f) => f());
    removeEventListener('albireo:lang', onLang);
    removeEventListener('keydown', onKey);
    removeEventListener('pointerdown', onListOut, true);
    removeEventListener('dragover', onDragOver);
    removeEventListener('dragleave', onDragLeave);
    removeEventListener('drop', onDrop);
    removeEventListener('dragend', onDragEnd);
    removeEventListener('mousemove', onMove);
    document.documentElement.removeEventListener('mouseleave', onLeave);
    if (orbitRaf) cancelAnimationFrame(orbitRaf);
    for (const url of attPreviews.values()) URL.revokeObjectURL(url);
    offSettings();
    chs.forEach((c) => c.destroy());
    cancelClear(); endBorrow(false); clearInterval(tick);
  };
}
