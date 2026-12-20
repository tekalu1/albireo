// 星の横の入力欄と吹き出し。承認 2026-12-19。
// 止める仕組み（承認済み 2026-12-17。docs/ui-rules.md の「AI の作業を止める」）：止めるのはトパーズの ■ 1 種類で、
//   吹き出しとマウスを借りる知らせに同じ形で出す。どこでも効く Ctrl+Alt+Esc（Mac は Control+Option+Delete。登録は Control+Alt+Backspace）。
//   Esc 単独で止まるのは、この窓に焦点があるときと、本物のマウスを借りる知らせが出ている間だけ。
//   星を押すと入力欄に焦点が移る。
//   止めた後は途中までの字幕を薄く残し、札を「止めました」と止まった時間に替え、［続ける］を出す。
//   作業中に足した頼み（打っても話しても）は応答を取り消してすぐ送り直す。
//   経過時間は作業の始めから札の横に出す。
import type { CharacterState, MainLayout, OperatingWhere } from '@shared/app';
import type { StopSource } from '@shared/agent';
import type { ComputerAsk } from '@shared/computer';
import type { SentPicture } from '@shared/content';
import type { Settings } from '@shared/settings';
import type { SpeechTone } from '@shared/speech-tone';
import { restartCaption } from './update-caption';
import type { UpdateState } from '@shared/update';
import { stopShortcutLabel } from '@shared/stop-shortcut';
import { Albireo, type CharacterHandle } from '../foundation';
import { liveSettings } from '../foundation/live-settings';
import { previewCount, watchPreviewCount } from '../pleiad-adapter/MainNotes';
import { trackMainMode, type RevealSource } from './main-mode';
import { startNotesBar } from './notes-bar';
import { pick, releaseOf } from '../settings/releases.js';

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
const PARTS = ['b-orb', 'rec-badge', 'bubble', 'co-tool', 'co-comp', 'up-slot', 'p-comments', 'b-toast', 'att-list', 'etab'];
const HIT = PARTS.map(name => '.' + name).join(', ');
/** AI の入力の呼び出しの間も人のクリックを受ける部品（■ で止める・知らせの止める・キャラの電源ボタン） */
const STOP_HIT = '[data-bstop], [data-toast-stop], [data-char]';
/** 星を押してから、引いて動かすとみなすまでの距離（CSS px。承認済み 2026-12-18。これより短ければクリック） */
const DRAG_PX = 6;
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
      'kbd.stop.mac': stopShortcutLabel('darwin'),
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
      'agent.error.notInstalled': '使う AI がこの PC に入っていません。設定で入れ方を確かめてください。',
      'agent.error.login': '使う AI にログインしていません。設定でログインしてください。',
      'voice.error': '声の用意ができていません。文字での指示は使えます。',
      'voice.stt.unavailable': '声を聞き取る用意ができていません。文字での指示は使えます。',
      'voice.tts.unavailable': '声で返す用意ができていません。返事は字幕に出ます。',
      'voice.mic.denied': 'マイクの許可がありません。OS の設定で許可してください。',
      'voice.mic.missing': 'マイクが見つかりません。つながっているか確かめてください。',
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
      'ask.login': '{site} のログイン情報を入れてください',
      'ask.loginFail': '{site} にログインできませんでした',
      'ask.user': 'ユーザー名',
      'ask.pass': 'パスワード',
      'toast.back.sub': '手が止まったら、また借ります',
      'composer.ph.stopped': '指示を変えて続ける',
      'composer.ph.off': '休み中・星を押すと起きます',
      'greet.done': 'よろしくお願いします。用があれば、ここを押すか話しかけてください。',
      'greet.ready': 'お待たせしました。用があれば、ここを押すか話しかけてください。',
      'orb.talk': '話しかける',
      'orb.show': 'Albireo を表示',
    },
    en: {
      'kbd.stop': 'Ctrl Alt Esc',
      'kbd.stop.mac': stopShortcutLabel('darwin'),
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
      'agent.error.notInstalled': "The AI you selected isn't installed on this PC. Check how to install it in Settings.",
      'agent.error.login': "You're not signed in to the AI you selected. Sign in from Settings.",
      'voice.error': "Voice isn't ready. You can still type instructions.",
      'voice.stt.unavailable': "Voice input isn't ready. You can still type instructions.",
      'voice.tts.unavailable': "Voice output isn't ready. Replies will appear as captions.",
      'voice.mic.denied': 'Microphone access is not allowed. Allow it in the OS settings.',
      'voice.mic.missing': "Couldn't find a microphone. Check that it's connected.",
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
      'ask.login': 'Enter your sign-in details for {site}',
      'ask.loginFail': "Couldn't sign in to {site}",
      'ask.user': 'Username',
      'ask.pass': 'Password',
      'toast.back.sub': "I'll borrow it again when you stop",
      'composer.ph.stopped': 'Change the instruction and continue',
      'composer.ph.off': 'Resting · click the star to wake',
      'greet.done': "Nice to meet you. I'll be right here. Click me or just talk.",
      'greet.ready': 'All set. Click me or just talk whenever you need me.',
      'orb.talk': 'Talk to Albireo',
      'orb.show': 'Show Albireo',
    },
  });
  ui.mount(root);

  const shell = root, orb = $('[data-orb]'), bubble = $('[data-bubble]');
  const reqEl = $('[data-req-p]'), reqLine = $('.req-line');
  const listenWin = $('[data-lwin]'), aiWin = $('[data-awin]');
  const charEl = $('[data-char]'), comp = $<HTMLFormElement>('[data-comp]'), mic = $('[data-mic]');
  const inp = $<HTMLInputElement>('[data-inp]'), slot = $('[data-slot]');
  const brow = $('[data-brow]'), bslot = $('[data-bslot]');
  const askB = $('[data-ask]'), bdone = $('[data-bdone]');
  const form = $<HTMLFormElement>('[data-lform]');
  // 入れ物ごとのボタン（モックの BTN。残るボタンは滑り、消えるボタンは縮んで消え、新しいボタンははねて出る）
  const slotBtns = { send: $('[data-send]') };
  const bslotBtns: Record<string, HTMLElement> = { stop: $('[data-bstop]'), go: $('[data-bgo]') };
  // 止めるキーの案内は本体の登録（computer/index.ts の stopShortcut）に合わせる。
  // Mac の Control+Alt+Backspace は、設定・オンボーディングと同じ「Control+Option+Delete」と書く
  if (bridge.platform === 'darwin') bslotBtns.stop.dataset.kbd = 'kbd.stop.mac';
  const toast = $('[data-toast]'), t1 = $('[data-t1]'), t2 = $('[data-t2]'), live = $('[data-live]');
  const liveReply = $('[data-live-cap]');
  const etab = $('[data-etab]'), recBadge = $('[data-recbadge]');
  const chs: CharacterHandle[] = [
    A.createCharacter($<HTMLCanvasElement>('[data-cv]'), { state: 'on', pointerTarget: $('.res-a'), edgeFade: true }),
  ];
  const sh = ui.shine(comp);
  // 返事の窓：細い棒と、続きがあるときだけ上下の端をフェード（承認済み 2026-12-20）
  const scrolls = [ui.scrollArea(aiWin)];

  const S = {
    base: 'on' as CharacterState, // 本体が流した状態
    where: null as OperatingWhere,
    act: null as null | { k: Exclude<OperatingWhere, null>; text?: string }, // この作業で最後に動いた道具の場所と title（道具の間も札に残す）
    view: 'on' as CharacterState, // いま見せている状態
    off: false, muted: false, open: false,
    borrow: null as Borrow | null,
    ask: null as ComputerAsk | null, // 人に頼んでいる欄（computer:ask）
    askSpeech: '', // ログインを頼む文（声で読む。字幕には出さない）
    cap: null as null | { who: 'ai' | 'human'; text: string; h: Caption; n: number },
    clearT: 0 as ReturnType<typeof setTimeout> | 0, toastT: 0 as ReturnType<typeof setTimeout> | 0,

    sending: 0, // 送った頼みを本体が受け取るまで（その間に来る前の頼みの終わり・読み上げの止まりは字幕に出さない）
    holdT: 0 as ReturnType<typeof setTimeout> | 0, // 考える・操作する → 待機 の間を 1 拍待つ（すぐ話し始めるなら待機を挟まない）
    restarting: false, // 更新で再起動に入った（キャラを休ませる）
    running: false, // 本体の頼みが走っている（agent:stream の start から end まで）
    stopped: false, // 人が止めた後（「止めました」と［続ける］を出す。次の頼みか［続ける］まで）
    hidBub: false, // 止めた後の吹き出しを、字幕が消える時間の後に閉じた
    t0: 0, // 作業を始めた時刻（経過時間の起点。0 は作業していない）
    frozen: 0, // 止めた時の経過時間（秒）。［続ける］・言い直しはここから数える
    await: false, // 返事が質問・確認で終わり、人の返事を待っている（吹き出しを消さず、青い枠と首かしげで待つ）
    segTone: 'normal' as SpeechTone, // 読み上げている区切りの調子（重要・注意。話している間のキャラの顔。voice:speaking の tone）
    replyTone: 'normal' as SpeechTone, // 返事の全体の調子（agent:stream の end の tone。AI が文の頭に付けた印から本体が決める）
    errCap: false, // いまの字幕はエラーの知らせ（赤い枠で出し、待機に戻ったらキャラだけ落ち着かせる）
    spoke: false, // この頼みの返事を声で読んだ（読まなかった文字だけの返事は、待機に戻るときに一度だけ弾む・身震いする）
  };
  const capEl = () => $('[data-cap]');
  const listenEl = () => $('[data-lcap]');
  const whereEl = () => $('[data-where]');
  const busy = () => BUSY.has(S.view);
  const say = (k: string) => { live.textContent = t(k); };
  /** 返事の本文をスクリーンリーダーへ届ける（字幕は aria-hidden なので、別の live の領域に出す。同じ文は二度読まない） */
  const announce = (text: string) => { if (liveReply.textContent !== text) liveReply.textContent = text; };
  /** 返事の窓に積み上げた文（承認済み 2026-12-20）。文ごとに消さず、話した分を残す */
  const flow = {
    text: '', // 窓に出ている返事（文をつないだもの）
    sents: [] as { text: string; h: Caption }[],
    cur: null as null | { text: string; h: Caption }, // いま話している文（voice:speaking の text と見比べる）
  };
  /** 英語の文どうしなど、つなぐと語がくっつく所にだけ空白を入れる（日本語は句読点の後ろに空けない） */
  const CJK_END = /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef。、！？…」』）]$/;
  const CJK_START = /^[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/;
  const needsSpace = (a: string, b: string) => !/\s$/.test(a) && !/^\s/.test(b) && !CJK_END.test(a) && !CJK_START.test(b);

  // ---------- 置き場（承認済み 2026-12-18。本体の main-window.ts が win:layout で渡す） ----------
  /** いまの置き場（開く向き・星の位置・隠しているか） */
  let lay: MainLayout | null = null;
  /** 隠した時点で出ていた吹き出しの印。同じ吹き出しが続く間は、隠したままにする（承認済み 2026-12-18 の「一時的に隠す」） */
  let hidSig = '';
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
    shell.dataset.ox = l.dir.x;
    shell.dataset.oy = l.dir.y;
    // 札（ツールチップ）は開く側に出す
    const side = l.dir.x === 'left' ? 'left' : 'right';
    orb.dataset.tipSide = side;
    recBadge.dataset.tipSide = side;
    for (const b of tools.querySelectorAll('button')) b.dataset.tipSide = side;
    for (const b of shell.querySelectorAll<HTMLElement>('.up-chip[data-tip]')) b.dataset.tipSide = side;
    // 隠す・戻す（隠すときは吹き出しと知らせも下げる。端のタブは星のあった側）
    const hid = !!l.hidden;
    shell.toggleAttribute('data-hidden', hid);
    if (l.hidden) {
      etab.dataset.side = l.hidden.side;
      etab.dataset.tipSide = l.hidden.side === 'right' ? 'left' : 'right';
      shell.style.setProperty('--tab-y', px(l.hidden.tabY));
    }
    if (hid && !was?.hidden) {
      reveal(false);
      closeList();
      // 作業中に隠しても、いま出ている吹き出しがそのまま続く間は星を戻さない（新しい知らせが来たら戻す）
      hidSig = bubbleSig;
      if (!bubble.hidden) { shown.set(bubble, false); bubble.hidden = true; }
      if (!toast.hidden) ui.hide(toast, { y: -ui.num('--sz-rise') });
      etab.hidden = false;
      ui.fade(etab, { opacity: [0, 1] }, '--dur-base');
    } else if (!hid && was?.hidden) {
      hidSig = '';
      etab.hidden = true;
      void ui.show(orb, { scale: 0.6, y: 0 });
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
    const on = !!inp.value || [...form.querySelectorAll('input')].some((i) => !!i.value);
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
      void ui.show(el, { y, scale: 0.94 });
    } else {
      ui.move(el, { opacity: 0, y, scale: 0.94 }, 'pop', '--dur-fade').then(() => { if (shown.get(el) === false) el.hidden = true; });
    }
  }

  // ---------- 吹き出しの枠（承認済み 2026-12-20。docs/ui-rules.md の「吹き出しを星の横に置く」） ----------
  // 形が変わるとき（聞き取り → 作業 → 返事 → 読み返し）だけ、高さを 240ms の ease-out で開閉する。
  // 返事の文が増える間は形が変わらないので、高さは動かない
  let bubbleSig = '';
  let resizeId = 0, resizeAnim: { stop(): void } | null = null;
  function resizeBubble(change: () => void, animate: boolean) {
    const had = !bubble.hidden && bubble.offsetHeight > 0;
    const from = had ? bubble.offsetHeight : 0;
    resizeAnim?.stop(); resizeAnim = null;
    const id = ++resizeId;
    bubble.style.height = '';
    change();
    if (!animate || ui.reduce || !had || bubble.hidden) { bubble.style.height = ''; return; }
    const to = bubble.offsetHeight;
    if (!to || Math.abs(to - from) < 0.5) return;
    bubble.style.height = px(from);
    const anim = ui.animate(bubble, { height: [from, to] }, ui.time('--dur-base', 'easeOut'));
    resizeAnim = anim;
    void Promise.resolve(anim).then(() => { if (id === resizeId) { bubble.style.height = ''; resizeAnim = null; } });
  }
  type BubbleView = {
    on: boolean;
    mode: 'hidden' | 'listen' | 'work' | 'turn' | 'note' | 'ask';
    header: boolean; req: boolean; ai: boolean; listen: boolean; note: boolean; row: boolean;
  };
  /** いま吹き出しに何を出すか（聞き取り・作業・返事・知らせ・人の欄） */
  function bubbleView(): BubbleView {
    const textCap = capEl().textContent?.trim() ?? '';
    const chip = !!chipSpec() || (shown.get(whereEl()) ?? !whereEl().hidden);
    const row = bslotKinds().length > 0;
    const header = chip || row;
    const ask = !!S.ask, askLogin = S.ask?.kind === 'login';
    const human = S.cap?.who === 'human';
    // 聞き取り中（と、送る直前の人の字幕）は聞き取りの窓に出す。止めた後の頼みは頼みの行に出す
    const listen = !ask && human && !S.stopped && !busy();
    const reqText = reqEl.textContent?.trim() ?? '';
    const req = !listen && !!reqText;
    // ログインの欄は字幕の代わりに欄の頭に文を出す。確認を渡す欄は AI の頼みの文を残して下に［終わった］を置く
    const ai = !listen && !askLogin && S.cap?.who === 'ai' && !!textCap;
    const headerOn = header && !listen;
    const mode: BubbleView['mode'] = ask ? 'ask'
      : listen ? 'listen'
      : ai ? (req && !ask ? 'turn' : 'note')
      : headerOn ? 'work'
      : 'hidden';
    const note = ai && (mode === 'note' || ask);
    return { on: !S.hidBub && mode !== 'hidden', mode, header: headerOn, req, ai, listen, note, row };
  }
  function sync(instant = false) {
    const v = bubbleView();
    if (!v.on) { bubbleSig = ''; if (lay?.hidden) hidSig = ''; closeList(); presence(bubble, false, instant); return; }
    const sig = `${v.mode}|${v.header ? 1 : 0}|${v.req ? 1 : 0}|${v.ai ? 1 : 0}|${v.listen ? 1 : 0}|${v.note ? 1 : 0}|${v.row ? 1 : 0}`;
    // 隠している間に吹き出しを出すときは、星を戻す（モックの setBubble）。
    // ただし隠した時点で出ていた吹き出し（作業中の見出しなど）が同じまま続く間は、隠したままにする
    if (lay?.hidden) {
      if (sig === hidSig) { bubbleSig = sig; presence(bubble, false, instant); return; }
      unhide();
    }
    if (sig !== bubbleSig || instant) {
      bubbleSig = sig;
      resizeBubble(() => {
        bubble.classList.toggle('has-row', v.row);
        bubble.toggleAttribute('data-wide', v.header);
        bubble.toggleAttribute('data-note', v.note);
        if (v.header && brow.hidden && !instant) void ui.show(brow, { scale: 1, kind: 'slide' });
        else brow.hidden = !v.header;
        reqLine.hidden = !v.req;
        listenWin.hidden = !v.listen;
        aiWin.hidden = !v.ai;
        if (!v.listen) {
          listenWin.removeAttribute('data-more'); listenWin.scrollTop = 0;
          const le = listenEl();
          if (le.textContent) { le.textContent = ''; le.style.opacity = ''; }
        }
      }, !instant);
    }
    presence(bubble, true, instant);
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
  // 連続した進捗は最後の題にまとめ、少なくとも一拍は読めるようにする。
  const queue = { at: 0, next: null as ChipSpec | null, t: 0 as ReturnType<typeof setTimeout> | 0 };
  function unq() { if (queue.t) clearTimeout(queue.t); queue.t = 0; queue.next = null; }
  function flush(w: HTMLElement, instant = false) {
    const c = queue.next;
    queue.next = null;
    if (!c || w.dataset.key === chipKey(c)) return;
    queue.at = performance.now();
    if (instant || w.hidden) fillChip(w, c);
    else {
      if (w.matches(':hover')) ui.hideTip();
      replaceText(chipText(w), () => replaceText(w.children[0] as HTMLElement, () => fillChip(w, c), true));
      fitTip(w);
    }
  }
  function swapChip(w: HTMLElement, c: ChipSpec, instant: boolean) {
    const q = queue;
    if (w.dataset.key === chipKey(c) && !q.next) { fitTip(w); return; }
    q.next = c;
    if (instant) { unq(); q.next = c; flush(w, true); return; }
    if (q.t) return;
    const left = q.at + ui.sec('--dur-beat') * 1000 - performance.now();
    if (left > 0) { q.t = setTimeout(() => { q.t = 0; flush(w); }, left); return; }
    flush(w);
  }
  function paintWhere(instant = false) {
    const spec = chipSpec(), kind = spec?.k ?? null, w = whereEl();
    const tm = w.querySelector<HTMLElement>('.tm')!;
    if (!spec) {
      delete w.dataset.k; delete w.dataset.key; unq();
      if (shown.get(w) ?? !w.hidden) { shown.set(w, false); if (instant) w.hidden = true; else void ui.hide(w).then(() => { if (shown.get(w) === false) w.hidden = true; sync(); }); }
      sync(instant);
      return;
    }
    const was = !!w.dataset.k && !w.hidden;
    if (!was) {
      // 札が出るとき：中身をすぐ入れてから出す
      unq(); fillChip(w, spec); queue.at = performance.now();
    } else if (EDGE.has(w.dataset.k as Chip) || EDGE.has(kind!)) {
      // 作業の区切り（止めました・人の番へ移る・戻る）は、今までどおり札ごと替える
      if (w.dataset.key !== chipKey(spec)) { unq(); queue.next = spec; flush(w, instant); }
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
    if (instant) { kinds.forEach((k) => ui.animate(els[k], { opacity: 1, scale: 1, x: 0 }, { duration: 0 }).complete()); return; }
    const w1 = box.offsetWidth;
    for (const k of kinds) {
      const e = els[k], a = first.get(k);
      if (a) {
        const dx = a.right - e.getBoundingClientRect().right;
        if (dx) ui.move(e, { x: [dx, 0] }, 'slide');
      } else {
        void ui.show(e, { scale: 0.6, y: 0 });
      }
    }
    if (w0 !== w1 && !ui.reduce) ui.move(box, { width: [w0, w1] }, 'morph').then(() => { box.style.width = ''; });
  }

  /** 状態が変わったときに、札・ボタン・吹き出しをまとめて合わせる */
  function paint(instant = false) {
    paintWhere(instant);
    setBtns(bslot, bslotKinds(), bslotBtns, instant);
    slotForInput(instant);
    capEl().toggleAttribute('data-dim', S.stopped && S.cap?.who !== 'human');
    sync(instant);
  }

  // ---------- 頼みに付けた絵（承認済みモック 05-annotation） ----------
  // 頼みの行と人の頼みの字幕（吹き出し）の左に、その頼みで送った絵の縮み絵を出す。次の頼みを送ると替わり、
  // 線の無い頼みなら出さない（05-2）。押すとコンテンツの窓に出し直す（05-1 の B）。3 枚以上は 1 枚目と「+N」で、押すと一覧
  const THUMBS_SHOWN = 2; // 2 枚までは並べる（モックの MAX_THUMBS。形の決まり）
  const fill = (k: string, v: Record<string, string | number>) => Object.entries(v).reduce((s, [a, b]) => s.replace(`{${a}}`, String(b)), t(k));
  let sentPics: SentPicture[] = [];
  const ratt = $('[data-ratt]'), batt = $('[data-batt]');
  const openSent = (p: SentPicture) => { ui.sfx('tick'); call(bridge.invoke('content:openSent', { path: p.path, name: p.name })); };
  function thumbEl(p: SentPicture, tag: 'button' | 'span') {
    const el = document.createElement(tag);
    el.className = 'att';
    const img = new Image();
    img.className = 'pic'; img.alt = ''; img.src = p.thumb;
    el.append(img);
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
    els.forEach((c) => { void ui.show(c, { scale: 0.8, y: 0 }); });
  }
  /** 字幕の縮み絵は人の頼みの字幕のときだけ（AI の字幕に替わったら下げる。吹き出しでは頼みの行へ移る） */
  const paintBatt = () => { const list = S.cap?.who === 'human' ? sentPics : []; setAtts(batt, list); };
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
      const sub = document.createElement('span'); sub.textContent = p.comments ? fill('att.comments', { n: p.comments }) : t('att.lines');
      tx.append(nm, sub);
      row.append(thumbEl(p, 'span'), tx);
      row.addEventListener('click', () => { closeList(); openSent(p); });
      return row;
    }));
    shell.append(el);
    ui.mount(el);
    // 押した数の上に出し（入らなければ下）、右端を吹き出しの右端に揃える（モックの .mbg.ls）。左右は窓の中に収める
    const r = anchor.getBoundingClientRect(), gap = ui.num('--sp-2');
    // 右へ開いているときは左端をそろえる（承認済み 2026-12-18 の開く向きの反転）
    const box = (anchor.closest('.bubble') ?? anchor).getBoundingClientRect();
    const edge = lay?.dir.x === 'right' ? box.left : box.right - el.offsetWidth;
    const left = Math.max(gap, Math.min(edge, innerWidth - el.offsetWidth - gap));
    const top = r.top - gap - el.offsetHeight >= gap ? r.top - gap - el.offsetHeight : r.bottom + gap;
    el.style.left = `${left}px`; el.style.top = `${top}px`; // design-ignore: 押した所から測った位置
    void ui.show(el, { y: 0 });
    el.querySelector<HTMLElement>('.row')?.focus({ preventScroll: true });
    list = { el, anchor };
  }
  const onListOut = (e: PointerEvent) => { if (list && !list.el.contains(e.target as Node) && !list.anchor.contains(e.target as Node)) closeList(); };
  addEventListener('pointerdown', onListOut, true);

  // ---------- 字幕 ----------
  // 直前の 1 往復（人の頼みと AI の返事の全文）。吹き出しでは次の頼みまで残し、星だけのときは読む時間の後に消す
  const last = { req: '', reply: '' };
  let voiceNotice: { key: string; text: string } | null = null;
  function setReq(text: string) {
    if (text !== reqEl.textContent) {
      if (!reqEl.hidden && text) replaceText(reqEl, () => { reqEl.textContent = text; }, false, true);
      else {
        reqEl.textContent = text;
        if (text) void ui.show(reqEl, { scale: 1, kind: 'slide' });
        else reqEl.hidden = true;
      }
    }
    setAtts(ratt, text ? sentPics : []);
  }
  function cancelClear() { if (S.clearT) { clearTimeout(S.clearT); S.clearT = 0; } }
  /** 返事の窓のスクロール。文が増えたとき・終わって先頭へ戻すときは滑らかに動かす（動きを減らす設定ではすぐ移す） */
  let scrollRaf = 0, scrollId = 0;
  function cancelScroll() { if (scrollRaf) { cancelAnimationFrame(scrollRaf); scrollRaf = 0; } scrollId++; }
  function scrollAiTo(target: number, smooth = true) {
    const el = aiWin;
    cancelScroll();
    if (!smooth || ui.reduce) { el.scrollTop = target; return; }
    const from = el.scrollTop, d = target - from;
    if (Math.abs(d) < 1) return;
    const dur = ui.sec('--dur-bub-scroll') * 1000, t0 = performance.now(), id = scrollId;
    const step = () => {
      if (id !== scrollId) return;
      const p = Math.min(1, (performance.now() - t0) / dur);
      el.scrollTop = from + d * (1 - Math.pow(1 - p, 3));
      if (p < 1) scrollRaf = requestAnimationFrame(step); else scrollRaf = 0;
    };
    scrollRaf = requestAnimationFrame(step);
  }
  /** 返事の窓を空にする（次のターン・次の頼みのとき） */
  function resetFlow(clearDom = true) {
    flow.text = ''; flow.sents = []; flow.cur = null;
    cancelScroll();
    aiWin.scrollTop = 0;
    if (clearDom) {
      const c = capEl();
      c.textContent = ''; c.style.opacity = ''; c.removeAttribute('data-dim');
    }
  }
  /** 積み上げた文の 1 つ分の点灯（土台の caption() と同じく、語ごとに --on を 1 へ薄く上げる） */
  function captionHandle(spans: HTMLElement[]): Caption {
    return {
      spans,
      light(i) { const s = spans[i]; if (s) ui.fade(s, { '--on': 1 }, '--dur-base'); },
      all() { spans.forEach((s) => ui.fade(s, { '--on': 1 }, '--dur-base')); },
      push(i) { const s = spans[i]; if (s) ui.fade(s, { '--on': 1 }, '--dur-base'); },
    };
  }
  /** 話し始めた文を返事の窓の下へ足す（前の文は消さない。承認済み 2026-12-20） */
  function appendSentence(text: string): Caption {
    const el = capEl();
    el.style.opacity = '';
    el.dataset.who = 'ai';
    el.removeAttribute('data-dim');
    const sep = flow.text !== '' && needsSpace(flow.text, text);
    if (sep) el.append(document.createTextNode(' '));
    const spans = (ui.words(text) as string[]).map((w) => {
      const s = document.createElement('span'); s.className = 'w'; s.textContent = w; s.style.setProperty('--on', '0'); el.append(s); return s;
    });
    const h = captionHandle(spans);
    flow.text += (sep ? ' ' : '') + text;
    flow.sents.push({ text, h });
    flow.cur = { text, h };
    S.cap = { who: 'ai', text: flow.text, h, n: flow.sents.reduce((n, x) => n + x.h.spans.length, 0) };
    sync();
    scrollAiTo(Math.max(0, aiWin.scrollHeight - aiWin.clientHeight));
    return h;
  }
  function clearCap() {
    cancelClear(); S.cap = null; voiceNotice = null;
    // 読み上げた返事は領域から消す（同じ返事を出し直したときに、もう一度読み上げられるように）
    liveReply.textContent = '';
    endAwait(); resetTone();
    if (S.view !== 'speaking') chs.forEach((c) => c.setTone('normal'));
    paintBatt();
    setReq('');
    flow.text = ''; flow.sents = []; flow.cur = null; cancelScroll();
    aiWin.scrollTop = 0;
    const l = listenEl(), c = capEl();
    l.removeAttribute('data-live'); l.removeAttribute('data-dim'); c.removeAttribute('data-dim');
    const p1 = l.textContent ? ui.clearCaption(l) : Promise.resolve();
    const p2 = c.textContent ? ui.clearCaption(c) : Promise.resolve();
    return Promise.all([p1, p2]).then(() => sync());
  }
  /** 待機に戻ってから字幕を消す。星だけのときの返事は読む時間だけ残す */
  function clearLater() {
    cancelClear();
    // 人の返事を待つ間は消さない（話し始める・送る・止める・開閉で endAwait した後に、改めて数える）
    if (S.await) return;
    const reply = S.cap?.who === 'ai';
    // 吹き出しでは、返事と、止めた後の字幕（返事の前に止めたときは頼み）を次の頼みまで残す
    if (S.open && (reply || S.stopped)) return;
    const ms = reply
      ? Math.min(ui.sec('--dur-read-max'), ui.sec('--dur-read') + S.cap!.text.length * ui.sec('--dur-read-ch')) * 1000
      : ui.sec('--dur-beat') * 2 * 1000; // モックの idle の前の間
    S.clearT = setTimeout(() => {
      S.clearT = 0;
      if (busy() || S.view === 'listening' || (S.open && (S.cap?.who === 'ai' || S.stopped)) || bubble.matches(':hover')) return;
      // 止めた後は、字幕が消える時間で吹き出しごと閉じる（札・［続ける］も）。入力欄を出せば、また出る
      if (S.stopped && !S.open) S.hidBub = true;
      void clearCap();
      sync();
    }, ms);
  }
  function showCap(text: string, who: 'ai' | 'human', all = true) {
    cancelClear(); voiceNotice = null;
    S.hidBub = false;
    endAwait(); resetTone();
    let h!: Caption;
    if (who === 'human') {
      resetFlow(true);
      const el = listenEl(); el.style.opacity = '';
      el.removeAttribute('data-dim'); el.removeAttribute('data-live');
      h = ui.caption(el, text, { who }) as Caption;
      if (all) h.all();
      S.cap = { who, text, h, n: h.spans.length };
      last.req = text; last.reply = '';
      setReq(last.req);
      paintBatt();
      sync();
    } else {
      flow.text = ''; flow.sents = []; flow.cur = null;
      cancelScroll();
      const le = listenEl(); le.textContent = ''; le.style.opacity = '';
      const el = capEl(); el.style.opacity = ''; el.removeAttribute('data-live');
      // 止めた後の字幕は薄く残す（語の明るさの行き先を --c-ink-3 にする。orb.css の [data-dim]）
      el.toggleAttribute('data-dim', S.stopped);
      h = ui.caption(el, text, { who }) as Caption;
      if (all) h.all();
      flow.text = text; flow.sents = [{ text, h }]; flow.cur = { text, h };
      S.cap = { who, text, h, n: h.spans.length };
      announce(text);
      setReq(last.req);
      paintBatt();
      const hadScroll = !aiWin.hidden && aiWin.scrollTop > 0;
      sync();
      if (hadScroll) scrollAiTo(0, true); else { cancelScroll(); aiWin.scrollTop = 0; }
    }
    return h;
  }
  /** 返事が終わったら、話した文を返事の全文に替えて残し、先頭から読み返せるようにする */
  function settle() {
    if (S.stopped) { capEl().toggleAttribute('data-dim', S.cap?.who !== 'human'); clearLater(); return; }
    if (last.reply && (!S.cap || S.cap.who === 'ai')) {
      if (S.cap?.text !== last.reply) showCap(last.reply, 'ai');
      else {
        flow.sents.forEach((s) => s.h.all());
        scrollAiTo(0, true);
      }
      announce(last.reply);
    }
    applyReplyTone();
    clearLater();
  }

  // ---------- 返事の調子（重要な結論・注意・返事待ち） ----------
  // 吹き出しの枠（orb.css の [data-tone]）と、キャラの顔（character.js の setTone）。
  // 調子は返事を作る AI が文の頭に付けた印で決まる（本体が剥がして voice:speaking・agent:stream の tone で届ける。@shared/speech-tone）
  function setBubbleTone(tone: SpeechTone) {
    if (tone === 'normal') delete bubble.dataset.tone; else bubble.dataset.tone = tone;
  }
  /** 字幕を替えた・消した：枠とエラーの印を外す（キャラの顔は呼んだ側が決める） */
  function resetTone() { S.errCap = false; S.segTone = 'normal'; setBubbleTone('normal'); }
  /** 返事待ちに入る：吹き出しを消さず、青い枠で残し、キャラは首をかしげて正面を見て待つ */
  function startAwait() {
    S.await = true;
    cancelClear();
    setBubbleTone('ask');
    chs.forEach((c) => c.setTone('await'));
  }
  /** 返事待ちを解く（人が話し始めた・送った・止めた・開閉した・休ませた） */
  function endAwait() {
    if (!S.await) return;
    S.await = false;
    setBubbleTone('normal');
    chs.forEach((c) => c.setTone('normal'));
  }
  /** 待機に戻った返事の調子を当てる。質問・確認で終われば返事待ち、重要・注意なら枠だけ残し、キャラは落ち着かせる */
  function applyReplyTone() {
    // AI の字幕が出ていないとき（止めた・人の字幕のまま）は返事の調子を当てない
    const tone: SpeechTone = S.errCap ? 'alert' : S.cap?.who === 'ai' && S.cap.text ? S.replyTone : 'normal';
    if (tone === 'ask' && !S.stopped) { startAwait(); return; }
    setBubbleTone(tone === 'ask' ? 'normal' : tone);
    chs.forEach((c) => c.setTone('normal'));
    // 声で読まなかった返事は、出したときに一度だけ弾む（重要）・身震いする（注意）。エラーは出したときに震えている
    if (S.spoke || S.errCap) return;
    if (tone === 'highlight') chs.forEach((c) => c.triggerBurst());
    else if (tone === 'alert') chs.forEach((c) => c.triggerShiver());
  }
  /** 読み上げている語が見えるように、返事の窓の中だけをスクロールする（窓や外の入れ物は動かさない） */
  function follow(span: HTMLElement | undefined) {
    const box = aiWin;
    if (!span || box.hidden || box.scrollHeight <= box.clientHeight) return;
    const b = box.getBoundingClientRect(), r = span.getBoundingClientRect();
    const fade = ui.num('--sz-scroll-fade');
    let target = box.scrollTop;
    if (r.bottom > b.bottom - fade) target += r.bottom - (b.bottom - fade);
    else if (r.top < b.top + fade) target -= b.top + fade - r.top;
    if (target !== box.scrollTop) scrollAiTo(target, true);
  }
  /** 聞き取りの途中：聞こえた語はすぐ見せる。前に出した語はそのまま、新しい語だけ下から短く浮かせる（聞き取りの窓は 2 行に固定） */
  function liveCap(text: string) {
    cancelClear(); voiceNotice = null;
    // 話している頼みの絵はまだ送っていない。前の頼みの縮み絵は下げる（送ると content:sent で替わる）
    sentPics = [];
    last.req = text; last.reply = '';
    resetFlow(true);
    setReq(last.req); paintBatt();
    const el = listenEl(); el.style.opacity = '';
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
    // 2 行を超えたら、最新の語が見えるように下へ寄せる。
    // 字幕の下に取ってある --sz-rise（新しい語の浮かび上がり分）は中身の高さから除く。
    // 除かないと、ちょうど 2 行でもあふれたと見なされ、上端のフェードと 6px のずれで 2 行目が切れる
    const content = listenEl().offsetHeight - ui.num('--sz-rise');
    listenWin.toggleAttribute('data-more', content > listenWin.clientHeight + 0.5);
    listenWin.scrollTop = Math.max(0, content - listenWin.clientHeight);
  }

  const placeholder = $('.ph span');
  function slotForInput(instant = false) {
    syncDraft();
    setBtns(slot, inp.value.trim() || previewCount() ? ['send'] : [], slotBtns, instant);
    placeholder.parentElement!.hidden = !!inp.value;
    // 休んでいる間は入力欄を使えないので、案内の文に替える（星を押すと起きる）
    const ph = S.view === 'off' ? 'composer.ph.off' : S.view === 'listening' ? 'composer.ph.listening' : S.stopped ? 'composer.ph.stopped' : 'composer.ph';
    if (placeholder.dataset.i18n !== ph) replaceText(placeholder, () => {
      placeholder.dataset.i18n = ph;
      A.i18n.apply(comp);
    });
  }

  // ---------- 状態の見た目 ----------
  function viewOf(): CharacterState {
    if (S.off || S.base === 'off' || S.restarting) return 'off';
    if (S.base === 'on' || S.base === 'muted') return S.muted ? 'muted' : 'on';
    return S.base;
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
    // 返事待ちは待機の間だけ。聞く・考える・操作する・話す・休むに移ったら解く
    if (m !== 'on' && m !== 'muted') endAwait();
    // 区切り待ちの弧は聞いている間だけ
    if (m !== 'listening') chs.forEach((c) => c.setCountdown(null));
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
    if (prev === 'listening') scheduleClose();
    if (m !== 'listening') { chs.forEach((c) => c.setMic(0)); mic.style.setProperty('--lv', '0'); }
    if (m !== 'speaking') { chs.forEach((c) => c.setLevel(0)); }
    // 話す間は、読んでいる区切りの調子の顔（重要・注意）。話し終えたら落ち着かせる（待機なら settle で返事の調子を当てる）
    if (m === 'speaking') chs.forEach((c) => c.setTone(speakTone(S.segTone)));
    else if (prev === 'speaking') chs.forEach((c) => c.setTone('normal'));
    if (STATE_SFX[m]) ui.sfx(STATE_SFX[m]);
    else if (m === 'speaking' && prev === 'operating') ui.sfx('done');
    // 作業が終わって待機に戻ったら、返事は全文にして残し、星だけのときは読む時間の後に消す
    if ((m === 'on' || m === 'muted') && (BUSY.has(prev) || prev === 'listening')) settle();
  }
  /** キャラと入力の縁の光。人に頼んでいる間は「聞いています」の姿で待つ（見た目だけ。S.base は聞く状態にしない。04） */
  function look() {
    const m = S.view, v: CharacterState = S.ask && m === 'operating' ? 'listening' : m;
    chs.forEach((c) => c.setState(v));
    // 光の縁は入力欄を閉じている間は回さない（見えない所で動かし続けない）。
    // 色・光量は閉じている間も合わせておく（開いた瞬間に古い色から移り変わらないように）
    if (v === 'off') { sh.stop(); sh.set({ gl: 0 }); return; }
    const s = SHINE[v];
    if (s) sh.set(s);
    if (!S.open) { sh.stop(); return; }
    if (s) sh.speed(s.sp);
  }
  /** 話している区切りの調子をキャラの顔にする（質問は話し終えてから待つので、話す間はふつう） */
  function speakTone(tone: SpeechTone) { return tone === 'ask' ? 'normal' : tone; }
  function clearHold() { if (S.holdT) { clearTimeout(S.holdT); S.holdT = 0; } }

  // ---------- 止める（吹き出し・入力欄・知らせの ■、キャラ、Esc） ----------
  /** 止めた後に入る（「止めました」と止まった時間・薄い字幕・［続ける］）。頼みが走っていたか、マウスを借りていたときだけ */
  function enterStopped() {
    if (S.stopped) return;
    S.frozen = S.t0 ? Math.max(0, Math.floor((Date.now() - S.t0) / SECOND)) : 0;
    S.stopped = true; S.hidBub = false;
    capEl().toggleAttribute('data-dim', S.cap?.who !== 'human');
  }
  function stopAll(source: StopSource = 'button') {
    const working = S.running || !!S.borrow;
    clearHold();
    endAwait();
    // 本体の共通停止で PC 操作、応答、読み上げを順に止める
    call(bridge.invoke('computer:stop', source));
    chs.forEach((c) => { c.setLevel(0); c.setMic(0); }); mic.style.setProperty('--lv', '0');
    S.where = null; S.act = null;
    if (source === 'off') return; // 休止時の表示と音は setOff でまとめて切り替える
    endBorrow(true);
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
    void clearCap();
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
    endAwait();
    if (off) chs.forEach((c) => c.setCountdown(null));
    if (off && (busy() || S.running || S.borrow)) stopAll('off');
    S.off = off;
    call(bridge.invoke('app:setOff', { off }));
    // OFF はマイクも止める。ON に戻すと、ミュートにする前のマイクの状態に戻る（Q-01）
    call(bridge.invoke('voice:setMic', { on: !off && !S.muted }));
    charEl.setAttribute('aria-checked', String(!off));
    menuState();
    charEl.dataset.i18nLabel = off ? 'char.wake' : 'char.sleep';
    A.i18n.apply(tools);
    ui.bulge(charEl, 1.12);
    inp.disabled = off;
    mic.toggleAttribute('disabled', off);
    if (off) {
      S.base = 'on';
      endBorrow(true);
      leaveStopped();
      void clearCap(); setWhere(null);
      if (S.open) reveal(false);
      if (!silent) ui.sfx('off');
    } else {
      if (!silent) ui.sfx('on');
    }
    render();
    if (charEl.matches(':hover')) ui.showTip(charEl, true);
  }
  function setMuted(m: boolean, { silent = false, send = true } = {}) {
    if (S.muted === m) return;
    S.muted = m;
    if (m) chs.forEach((c) => c.setCountdown(null));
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

  // 同じフレームで変わった行をまとめて測る。列の下に増えた分だけ上の部品を元の位置から滑らせる。
  // 吹き出しの高さは sync の resizeBubble が 240ms で開閉するので、ここでは触らない（承認済み 2026-12-20）
  const column = $('.co-col');
  const positions = new Map<HTMLElement, number>();
  function layout() {
    if (ui.reduce) { positions.clear(); return; }
    const down = shell.dataset.oy === 'down';
    for (const el of column.children as HTMLCollectionOf<HTMLElement>) {
      if (el === bubble || !el.offsetHeight) { positions.delete(el); continue; }
      const y = down ? el.offsetTop : el.offsetTop + el.offsetHeight - column.offsetHeight;
      const prev = positions.get(el);
      positions.set(el, y);
      if (prev !== undefined && prev !== y) ui.move(el, { y: [prev - y, 0] }, 'move');
    }
  }
  const observer = new MutationObserver(layout);
  observer.observe(column, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'data-wide'] });

  // 入れ替え前の文だけを残像として重ねる。入力値やフォームは複製しない。
  function replaceText(el: HTMLElement, change: () => void, rotate = false, fade = false) {
    if (!el.offsetWidth || !el.textContent && !el.children.length) { change(); return; }
    const old = el.cloneNode(true) as HTMLElement;
    old.setAttribute('aria-hidden', 'true');
    old.inert = true;
    const r = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    for (const prop of ['font', 'line-height', 'color', 'white-space', 'text-overflow', 'overflow', 'display', 'text-align']) {
      old.style.setProperty(prop, style.getPropertyValue(prop));
    }
    Object.assign(old.style, { position: 'fixed', left: px(r.left), top: px(r.top), width: px(r.width), height: px(r.height), pointerEvents: 'none', margin: '0' });
    const ghost = document.createElement('div');
    ghost.className = 'ghost';
    if (el.parentElement === toast) {
      [...old.children].forEach((child, i) => {
        const style = getComputedStyle(el.children[i]);
        Object.assign((child as HTMLElement).style, { font: style.font, color: style.color });
      });
    }
    ghost.append(old);
    shell.append(ghost);
    const y = fade ? 0 : ui.num('--sz-rise');
    ui.move(old, rotate ? { opacity: 0, scale: 0.5, rotate: -30 } : { opacity: 0, y: -y }, 'slide', fade ? '--dur-fast' : '--dur-fade').then(() => ghost.remove());
    change();
    el.style.opacity = '0';
    ui.move(el, rotate ? { opacity: [0, 1], scale: [0.5, 1], rotate: [30, 0] } : { opacity: [0, 1], y: [y, 0] }, 'slide', '--dur-co-swap');
  }

  function reportHome() {
    const el = orb;
    const r = el.getBoundingClientRect();
    call(bridge.invoke('win:orbRect', { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }));
  }
  const comments = $('.p-comments'), tools = $('.co-tools'), wrap = $('.orb-wrap');
  const count = $('[data-count]'), total = $('[data-total]'), previewList = $('.preview-list');
  count.addEventListener('click', () => {
    count.setAttribute('aria-expanded', String(previewList.hidden));
    presence(previewList, previewList.hidden);
  });
  function updateComments() {
    const n = previewCount();
    if (!n) {
      presence(previewList, false, true);
      count.setAttribute('aria-expanded', 'false');
    } else replaceText(total, () => { total.textContent = fill('att.comments', { n }); });
    presence(count, !!n);
    slotForInput();
  }
  const offComments = watchPreviewCount(updateComments);
  let intent = 0, grace = 0, generation = 0;
  let overStar = false, overPart = false;
  function zoomStar() {
    if (!ui.reduce) ui.move(wrap, { scale: overStar || S.open ? ui.num('--sz-orb-hover') / ui.num('--sz-orb') : 1 }, 'pop');
  }
  const syncMode = trackMainMode((mode) => call(bridge.invoke('win:setMainMode', { mode })));
  function reveal(open: boolean, source: RevealSource = 'hover') {
    const focus = syncMode(open, source);
    clearTimeout(intent); clearTimeout(grace); intent = grace = 0;
    if (open && focus && S.off) setOff(false);
    if (S.open !== open) {
      S.open = open;
      const id = ++generation;
      zoomStar();
      // 入力欄と同じばねで列を動かす。途中で反転したら現在の進み具合から続ける。
      const slide = ui.animate(column, { '--co-open': open ? 1 : 0 }, ui.reduce ? { duration: 0 } : ui.spring('slide'));
      void slide.then(() => { if (id === generation) refreshHit(); });
      if (open) {
        cancelClear();
        S.hidBub = false;
        if (!S.off && !S.cap && !busy() && last.reply) showCap(last.reply, 'ai');
        else if (S.stopped && !S.cap && last.req) showCap(last.req, 'human');
        sync();
      } else {
        ui.hideTip();
        if (!busy() && (S.cap || S.stopped)) clearLater();
      }
      const dir = lay?.dir.x === 'right' ? -1 : 1;
      const buttons = [...tools.querySelectorAll('button')];
      if (open) {
        tools.hidden = false;
        buttons.reverse();
      }
      const anims = buttons.map((b, i) => {
        const delay = ui.sec('--dur-stagger') * i * (open ? 2 : 1);
        const y = ui.num(open ? '--sp-4' : '--sp-3');
        if (open) b.style.opacity = '0';
        const opacity = open ? [0, 1] : 0;
        const time = { duration: ui.sec(open ? '--dur-base' : '--dur-fast'), delay };
        if (ui.reduce) return ui.animate(b, { opacity }, time);
        return ui.animate(b, { opacity, y: open ? [y, 0] : y, scale: open ? [0.6, 1] : 0.6 },
          { ...ui.spring(open ? 'pop' : 'press'), delay, opacity: time });
      });
      if (!open) void Promise.all(anims).then(() => { if (id === generation) tools.hidden = true; });
      for (const el of [comp, comments, upSlot]) {
        if (open) {
          el.hidden = false;
          el.style.opacity = '0';
          ui.move(el, { opacity: [0, 1], x: [dir * ui.num('--sp-6'), 0], scale: [0.96, 1] }, 'slide', '--dur-base');
        } else {
          ui.move(el, { opacity: 0, x: dir * ui.num('--sp-5'), scale: 0.96 }, 'slide').then(() => {
            if (id === generation) el.hidden = true;
          });
        }
      }
      look();
      slotForInput();
    }
    if (focus && open) inp.focus({ preventScroll: true });
  }
  function scheduleClose() {
    clearTimeout(grace); grace = 0;
    if (!S.open || overPart) return;
    grace = window.setTimeout(() => {
      grace = 0;
      if (!overPart && !draftOn && S.view !== 'listening' && !shell.querySelector('input:focus, :focus-visible')) reveal(false);
    }, ui.sec('--dur-co-grace') * SECOND);
  }
  function hover(star: boolean, part: boolean, fast = false) {
    if (star !== overStar) {
      overStar = star;
      zoomStar();
    }
    overPart = part;
    if (!star || fast) { clearTimeout(intent); intent = 0; }
    if (star && !intent && !S.open && !grab) {
      intent = window.setTimeout(() => {
        intent = 0;
        if (overStar && !grab) reveal(true);
      }, ui.sec('--dur-co-intent') * SECOND);
    }
    if (part) { clearTimeout(grace); grace = 0; }
    else if (!grace) scheduleClose();
  }
  // 道具のボタンで入力欄を畳んだ直後、本体が窓の焦点を外すと（Mac の win.blur）星に焦点が移ることがある。
  // その 1 回は Tab で来た焦点ではないので開き直さない（次にキーかポインターを使ったら元に戻す）
  let quietOrbFocus = false;
  const loudOrbFocus = () => { quietOrbFocus = false; };
  addEventListener('keydown', loudOrbFocus, true);
  addEventListener('pointerdown', loudOrbFocus, true);
  orb.addEventListener('focus', () => {
    if (quietOrbFocus) { quietOrbFocus = false; orb.blur(); return; }
    if (orb.matches(':focus-visible')) reveal(true, 'tab');
  });
  comp.addEventListener('pointerdown', (e) => {
    if (e.button === 0 && S.open && !S.off) reveal(true, 'composer');
  }, true);
  root.addEventListener('focusout', scheduleClose);
  const onBlur = () => {
    // ほかのアプリを押した＝添付の一覧の外を押した（透明な所のクリックは窓に届かないので、焦点が外れたら閉じる）
    closeList();
    (document.activeElement as HTMLElement | null)?.blur();
    if (!draftOn && S.view !== 'listening') reveal(false);
  };
  addEventListener('blur', onBlur);


  // ---------- 本物のマウスを借りる知らせ（computer:borrow） ----------
  /**
   * 数えずに、借りた瞬間から出す（承認済み 2026-12-17 の 02）。
   * now：借りている（「マウスを借りています」「動かすと、すぐ返します」）。
   * back：人が動かしたので返した（「マウスを返しました」「手が止まったら、また借ります」）。
   * done：作業の終わりに返した（「マウスを返しました」だけ。少し出してから消える）
   */
  function toastText(kind: 'now' | 'back' | 'done') {
    replaceText(t1.parentElement!, () => {
      t1.dataset.i18n = kind === 'now' ? 'toast.borrow' : 'toast.back';
      t2.dataset.i18n = kind === 'now' ? 'toast.borrow.sub' : 'toast.back.sub';
      t2.hidden = kind === 'done';
      A.i18n.apply(toast);
    });
  }
  function endBorrow(now: boolean) {
    S.borrow = null;
    if (S.toastT) { clearTimeout(S.toastT); S.toastT = 0; }
    if (now && !toast.hidden) ui.hide(toast, { y: -ui.num('--sz-rise') });
  }
  /** 知らせを出す。出ている間に中身が替わるときは小さく弾ませる（モック 02 の setToast） */
  function presentToast() {
    if (lay?.hidden) unhide();
    if (toast.hidden) void ui.show(toast, { y: -ui.num('--sz-drop') });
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
      S.toastT = setTimeout(() => { S.toastT = 0; ui.hide(toast, { y: -ui.num('--sz-rise') }); }, ui.sec('--dur-beat') * 1.2 * 1000);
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
    reveal(true, 'star');
  });
  charEl.addEventListener('click', () => setOff(!S.off));
  // 右クリック：トレイと同じメニュー（話しかける・電源・設定・マイク・終了）。左クリックの動きは変えない
  const menu = (e: MouseEvent) => { e.preventDefault(); call(bridge.invoke('win:menu', undefined)); };
  orb.addEventListener('contextmenu', menu);
  charEl.addEventListener('contextmenu', menu);
  // 画面に描き込む：入力欄を星に畳んでから、デスクトップのパレットを描くモードで開く
  $('[data-board]').addEventListener('click', () => {
    ui.sfx('tick');
    (document.activeElement as HTMLElement | null)?.blur();
    quietOrbFocus = true;
    reveal(false);
    call(bridge.invoke('computer:boardOpen', { mode: 'pencil' }));
  });
  bubble.addEventListener('mouseenter', cancelClear);
  bubble.addEventListener('mouseleave', () => { if (!busy() && S.view !== 'listening' && (S.cap || S.stopped)) clearLater(); });
  $('[data-settings]').addEventListener('click', () => { ui.sfx('tick'); call(bridge.invoke('win:open', { page: 'settings' })); });
  mic.addEventListener('click', () => setMuted(!S.muted));
  bslotBtns.stop.addEventListener('click', () => stopAll('bubble'));
  bslotBtns.go.addEventListener('click', resume);
  // ---------- 人に頼む欄（03-login・04-captcha） ----------
  const answerHandoff = () => { if (S.ask?.kind === 'handoff') call(bridge.invoke('computer:answer', { kind: 'handoff' })); };
  bdone.addEventListener('click', answerHandoff);
  const fields = (f: HTMLFormElement) => [f.querySelector<HTMLInputElement>('[data-lu]')!, f.querySelector<HTMLInputElement>('[data-lp]')!] as const;
  const filled = (f: HTMLFormElement) => { const [u, pw] = fields(f); return !!u.value.trim() && !!pw.value; };
  function syncForms() {
    syncDraft();
    form.querySelector('[data-lsave]')!.setAttribute('aria-disabled', String(!filled(form)));
  }
  function clearForms() { fields(form)[1].value = ''; syncForms(); }
  {
    const f = form;
    f.addEventListener('input', () => syncForms());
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
  function paintAsk(instant = false) {
    const a = S.ask, login = a?.kind === 'login';
    presence(askB, !!a, instant);
    presence(askB.querySelector<HTMLElement>('[data-ask-act]')!, a?.kind === 'handoff', instant);
    presence(form, login, instant);
    // 欄の出し入れで中身の高さが変わる。形の印を消して測り直す（消える欄は薄れてから隠れるので、その後にもう一度）
    bubbleSig = '';
    sync(instant);
    slotForInput(instant);
    if (!instant) setTimeout(() => { bubbleSig = ''; sync(); }, ui.sec('--dur-fade') * 1000);
  }
  /** ログインを頼む文（欄の頭と声に出す。言葉を替えたときも作り直せるように関数にしておく） */
  const loginText = (a: { site: string; failed?: boolean }) => t(a.failed ? 'ask.loginFail' : 'ask.login').replace('{site}', a.site);
  function setAsk(ask: ComputerAsk | null) {
    const prev = S.ask;
    S.ask = ask;
    if (ask?.kind === 'handoff') {
      S.hidBub = false;
      if (ask.message) showCap(ask.message, 'ai');
      // 頼みごとに 1 回、窓が出る音（emerge）。吹き出しが出ていれば少しふくらませる（もう一度頼むとき＝まだ通っていない）
      ui.sfx('emerge');
      if (!bubble.hidden) ui.bulge(bubble, 1.03);
    } else if (ask?.kind === 'login') {
      S.hidBub = false;
      const q = loginText(ask);
      {
        const f = form;
        const prompt = f.querySelector<HTMLElement>('[data-lq]')!;
        replaceText(prompt, () => { prompt.textContent = q; });
        const [u, pw] = fields(f);
        u.value = ask.user ?? (prev?.kind === 'login' && prev.site === ask.site ? u.value : '');
        pw.value = '';
      }
      syncForms();
      // 頼む文は声でも読む（03-4）。字幕は足さない
      S.askSpeech = q;
      call(bridge.invoke('voice:say', { text: q }));
    } else {
      fields(form)[0].value = '';
      clearForms();
      S.askSpeech = '';
    }
    paintAsk();
    look();
    paint();
  }
  $('[data-toast-stop]').addEventListener('click', () => stopAll('notice'));
  inp.addEventListener('input', () => slotForInput());
  comp.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = inp.value.trim();
    // 空の Enter は何もしない。プレビューのコメントがあればコメントだけでも送る（Pleiad の送り方と同じ）
    if ((!text && !previewCount()) || S.off) return;
    inp.value = '';
    ui.sfx('send');
    endAwait();
    // 前の頼みの縮み絵は下げる。この頼みで送った絵は content:sent で届く
    sentPics = [];
    // 作業中なら本体が頼みを足して送り直す。
    // 吹き出しでは足した頼みを上に出し、AI の字幕はそのまま残す（モックの steer）。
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
      if (busy() || S.running || S.borrow) stopAll('escape');
      else {
        (document.activeElement as HTMLElement | null)?.blur();
        reveal(false);
      }
    }
  };
  addEventListener('keydown', onKey);

  // ---------- 星を動かす（承認済み 2026-12-18 の ToBe-A） ----------
  // 押してから DRAG_PX 動いたら引くとみなし、本体へ画面の座標を送る（窓ごと動かすのは本体。離すと端・四隅へ吸い付く）
  let grab: null | { kind: 'orb'; el: HTMLElement; sx: number; sy: number; id: number; moved: boolean } = null;
  function grabStart(e: PointerEvent, kind: 'orb', el: HTMLElement) {
    if (e.button !== 0 || grab) return;
    grab = { kind, el, sx: e.screenX, sy: e.screenY, id: e.pointerId, moved: false };
    try { el.setPointerCapture(e.pointerId); } catch { /* 捕まえられなくても窓の中では動きが届く */ }
  }
  function grabMove(e: PointerEvent) {
    const g = grab;
    if (!g || e.pointerId !== g.id) return;
    if (!g.moved) {
      if (Math.hypot(e.screenX - g.sx, e.screenY - g.sy) < DRAG_PX) return;
      g.moved = true;
      g.el.dataset.drag = '';
      ui.hideTip();
      call(bridge.invoke('win:drag', { phase: 'start', kind: g.kind, x: g.sx, y: g.sy }));
    }
    call(bridge.invoke('win:drag', { phase: 'move', kind: g.kind, x: e.screenX, y: e.screenY }));
  }
  function grabEnd(e: PointerEvent, cancel = false) {
    const g = grab;
    if (!g || e.pointerId !== g.id) return;
    grab = null;
    try { g.el.releasePointerCapture(e.pointerId); } catch { /* もう離れている */ }
    if (!g.moved) return;
    delete g.el.dataset.drag;
    // 取り消し（pointercancel）は動かす前の場所へ戻す。この後 click は来ないので、次のクリックを飲まない
    if (cancel) { call(bridge.invoke('win:drag', { phase: 'cancel', kind: g.kind, x: e.screenX, y: e.screenY })); return; }
    if (g.kind === 'orb') dragged = true;
    call(bridge.invoke('win:drag', { phase: 'end', kind: g.kind, x: e.screenX, y: e.screenY }));
  }
  orb.addEventListener('pointerdown', (e) => grabStart(e, 'orb', orb));
  for (const el of [orb]) {
    el.addEventListener('pointermove', grabMove);
    el.addEventListener('pointerup', (e) => grabEnd(e));
    el.addEventListener('pointercancel', (e) => grabEnd(e, true));
  }
  // 焦点のある星を矢印キーで動かす（Shift で大きく）
  orb.addEventListener('keydown', (e) => {
    const m = ARROWS[e.key];
    if (!m) return;
    e.preventDefault();
    const step = e.shiftKey ? NUDGE_BIG : NUDGE;
    call(bridge.invoke('win:nudge', { dx: m[0] * step, dy: m[1] * step }));
  });
  // 端のタブ：押すと星が戻る。右クリックはいつものメニュー
  etab.addEventListener('click', () => { ui.sfx('emerge'); unhide(); });
  etab.addEventListener('contextmenu', menu);

  // 透明な所のクリックは下の窓へ通す（本体の setIgnoreMouseEvents。forward で動きだけは届く）。
  // ポインターの動きは 1 フレームに 1 回だけ見る（高リフレッシュレートのマウスで elementFromPoint を呼びすぎない）
  let hit = false, hitStop = false;
  const setHit = (on: boolean, stop = false) => {
    if (on === hit && stop === hitStop) return;
    hit = on; hitStop = stop;
    call(bridge.invoke('win:hit', { on, stop }));
  };
  let prevX = 0, prevY = 0;
  let moveRaf = 0, moveX = 0, moveY = 0;
  const onMove = (e: MouseEvent) => {
    moveX = e.clientX; moveY = e.clientY;
    if (moveRaf) return;
    moveRaf = requestAnimationFrame(() => {
      moveRaf = 0;
      const el = document.elementFromPoint(moveX, moveY);
      const part = !!el?.closest(HIT);
      hover(!!el?.closest('.b-orb'), part, Math.hypot(moveX - prevX, moveY - prevY) > ui.num('--sz-co-pass'));
      prevX = moveX; prevY = moveY;
      setHit(part, !!el?.closest(STOP_HIT));
    });
  };
  // 部品がポインターの下で消えたら、次のマウス移動を待たずにクリックを下へ通す。
  function refreshHit() {
    if (!hit) return;
    const el = document.elementFromPoint(moveX, moveY);
    if (!el?.closest(HIT)) { hover(false, false); setHit(false); }
    else setHit(true, !!el.closest(STOP_HIT));
  }
  const hitObserver = new MutationObserver(refreshHit);
  hitObserver.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'data-hidden'] });
  const onLeave = () => { if (moveRaf) { cancelAnimationFrame(moveRaf); moveRaf = 0; } hover(false, false); setHit(false); };
  addEventListener('mousemove', onMove);
  document.documentElement.addEventListener('mouseleave', onLeave);

  // いま見えている部品（HIT）の四角は、本体が聞いてきたときにだけ測って答える（win:partsAsk → win:parts）。
  // 本体は、AI の座標操作が Albireo 自身の見えている UI の上の点なら断る（computer/self-guard.ts）。
  // 変化を見張って送り続けない（動きや字幕の描画ごとに測らない）
  function answerParts(id: number) {
    const rects = [...document.querySelectorAll<HTMLElement>(HIT)].flatMap((el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return [];
      const name = PARTS.find(key => el.classList.contains(key))!;
      return [{ name, x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }];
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
    }),
    bridge.on('voice:mic', ({ level }) => {
      if (S.off || S.muted) return;
      chs.forEach((c) => c.setMic(level));
      mic.style.setProperty('--lv', String(level));
    }),
    // 人が話し終えてから送るまでの区切り待ち（星の外周の弧）。休み・マイクを切った間は出さない
    bridge.on('voice:turn', ({ progress }) => {
      const v = S.off || S.muted || S.view !== 'listening' ? null : progress;
      chs.forEach((c) => c.setCountdown(v));
    }),
    bridge.on('voice:transcript', ({ text }) => { if (!S.off && text.trim()) liveCap(text); }),
    bridge.on('voice:speaking', ({ text, wordIndex, done, tone }) => {
      if (S.off) return;
      // 止めた読み上げの終わり（今の文でない区切り）は出さない。新しい頼みを送った直後も同じ
      if (done && (S.sending || flow.cur?.text !== text)) return;
      // ログインを頼む文は欄の頭にだけ出す（字幕は足さない。03）
      if (S.askSpeech && text === S.askSpeech) return;
      S.spoke = true;
      // 新しい文は、前の文を残したまま返事の窓の下へ足す（承認済み 2026-12-20）
      if (flow.cur?.text !== text) {
        appendSentence(text);
        // 区切りごとの調子：重要は金、注意は赤の枠。質問の青は話し終えて待つときだけ
        S.segTone = tone ?? 'normal';
        setBubbleTone(speakTone(S.segTone));
        if (S.view === 'speaking') chs.forEach((c) => c.setTone(speakTone(S.segTone)));
      }
      const h = flow.cur!.h;
      if (typeof wordIndex === 'number') { for (let i = 0; i <= wordIndex; i++) h.light(i); follow(h.spans[wordIndex]); }
      if (done) h.all();
    }),
    bridge.on('agent:stream', (ev) => {
      // 新しい頼みの始め：経過時間はここから数える（前の返事を読み上げている間に始まると、作業中の見た目のまま続くため）。止めた後の続きは止まった時間から（render）
      if (ev.type === 'start') { S.running = true; S.act = null; S.spoke = false; S.replyTone = 'normal'; if (!S.stopped) S.t0 = Date.now(); }
      if (ev.type === 'end' || ev.type === 'error') S.running = false;
      // 返事の全体の調子（待機に戻るときの applyReplyTone が使う）。止めた返事は待たない
      if (ev.type === 'end') S.replyTone = ev.stopped ? 'normal' : ev.tone ?? 'normal';
      if (S.off) return;
      // 新しい頼みの始め：前の返事は、この頼みの作業の間に出さない（字幕を消し、待機に戻ったときにも出し直さない）。
      // 頼みの字幕（声の聞き取り・送った文字）はそのまま残す
      if (ev.type === 'start') {
        last.reply = '';
        if (S.cap?.who === 'ai') void clearCap(); else resetFlow(true);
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
        showCap(ev.text, 'ai'); if (!busy()) settle();
      }
      if (ev.type === 'error') {
        const msg = t(ev.message);
        const primary = msg && msg !== ev.message ? msg : t('agent.error.net');
        const extra = ev.supplement && t(ev.supplement);
        showCap(extra && extra !== ev.supplement ? primary + ' ' + extra : primary, 'ai');
        // 赤い枠と困り顔・身震いで知らせる。待機に戻ったら顔は落ち着かせ、枠は字幕が消えるまで残す
        S.errCap = true;
        setBubbleTone('alert');
        chs.forEach((c) => c.setTone('alert'));
        if (!busy()) clearLater();
      }
    }),
    bridge.on('computer:borrow', ({ phase }) => onBorrow(phase)),
    bridge.on('computer:ask', (ask) => setAsk(ask)),
    // 頼みを送った。その頼みで送った絵（無ければ空）で、頼みの行と吹き出しの縮み絵を替える
    bridge.on('content:sent', ({ pictures }) => {
      sentPics = pictures;
      closeList();
      setAtts(ratt, reqEl.textContent ? sentPics : []);
      paintBatt();
    }),
    bridge.on('win:mainMode', ({ mode }) => reveal(mode === 'compose', 'main')),
    bridge.on('win:layout', (l) => applyLayout(l)),
    bridge.on('win:partsAsk', ({ id }) => answerParts(id)),
    bridge.on('win:menuAction', ({ action }) => {
      if (action === 'power') setOff(!S.off);
      else if (!S.off) setMuted(!S.muted);
    }),
    // 声の「休んで」など（本体が待機中と確かめてから流す）。キャラを押したときと同じ休ませ方
    bridge.on('app:sleep', () => { if (!S.off) setOff(true); }),
    // コンテンツの窓が星から出る・星へ戻る（モックの desk.html：出るときは見上げて少し膨らみ、戻るときは受け止めて正面へ）
    bridge.on('win:contentFx', ({ kind, left }) => {
      const home = orb;
      if (kind === 'emerge') { ui.bulge(home, 1.08); chs.forEach((c) => c.setLook(-0.2, -0.7)); }
      else { ui.bulge(home, 1.12); if (left === 0) chs.forEach((c) => c.clearLook()); }
    }),
    // AI が画面に書いた印・指した所へ目を向ける（-1〜1。消したら正面）
    bridge.on('computer:look', (pt) => { chs.forEach((c) => { if (pt) c.setLook(pt.x, pt.y); else c.clearLook(); }); }),
    // オンボーディングの終わり（案 A）：星の横の吹き出しで挨拶を引き継ぐ
    bridge.on('win:greet', ({ again }) => {
      if (S.off) return;
      showCap(t(again ? 'greet.ready' : 'greet.done'), 'ai');
      ui.bulge(orb, 1.08);
      cancelClear();
      S.clearT = setTimeout(() => { S.clearT = 0; if (!busy() && S.view !== 'listening') void clearCap(); }, ui.sec('--dur-beat') * 6 * 1000);
    }),
    bridge.on('update:state', (s) => applyUpdate(s)),
  ];

  // ---------- 更新（update:state。モック mockups/update の setChip・chipEl） ----------
  // 入力欄の上に、準備できたら［再起動して更新］、作業中に押したら［作業のあとで再起動 ×］、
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
    noteTip(b, kind);
    return b;
  }
  /** 新しい版の題（update:state の notes の先頭。今の言葉）。読んでいない・読めなければ空 */
  function newTitle(): string {
    const r = upState?.notes?.[0];
    return r?.title ? pick(r.title, A.i18n.lang) : '';
  }
  /**
   * 押す前に、吹き出し（ほかのボタンと同じ data-tip）で新しい版の題を見せる。部品は足さない。
   * 題が無ければ今までどおり版だけ（吹き出しは出さない）。札を作ったあとに notes が届いたときも呼ぶ
   */
  function noteTip(b: HTMLElement, kind: string) {
    if (kind !== 'ready' && kind !== 'page') return;
    const title = newTitle(), label = t(kind === 'page' ? 'update.download' : 'update.restart'), version = upState?.version ?? '';
    b.setAttribute('aria-label', title ? tf('update.aria.installNotes', { label, version, title }) : tf(kind === 'page' ? 'update.aria.download' : 'update.aria.install', { label, version }));
    if (!title || 'tip' in b.dataset) return;
    // 星のまわりのほかのボタンと同じく、開く側に出す（applyLayout が星の位置に合わせて直す）
    b.dataset.tip = ''; b.dataset.tipSide = shell.dataset.ox === 'left' ? 'left' : 'right';
    ui.mount(b.parentElement ?? b);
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
    let el: HTMLElement | null = null;
    if (kind) {
      el = upChipEl(kind); el.style.opacity = '0';
      upSlot.append(el); ui.mount(el.parentNode as HTMLElement); spinUp(el);
      upChip = el;
    }
    if (instant) {
      old?.remove();
      if (el) el.style.opacity = '1';
      return;
    }
    if (old) ui.move(old, { opacity: 0, scale: 0.9 }, 'press', '--dur-fast').then(() => old.remove());
    if (el) void ui.show(el);
  }
  function applyUpdate(s: UpdateState) {
    upState = s;
    // 再起動に入ったらキャラを休ませる（モックの restarting は setState('off')）
    const restarting = !!(s.restarting && s.enabled);
    const caption = restartCaption(S, restarting);
    if (S.restarting !== restarting) { S.restarting = restarting; render(); }
    if (caption) showCap(t(caption), 'ai');
    if (s.restartFailed && !upSeen) {
      upSeen = true;
      if (!S.off) showCap(t('update.error'), 'ai');
      call(bridge.invoke('update:seen', undefined));
    }
    // 更新した直後の起動：字幕で 1 回だけ知らせる（声では言わない）
    if (s.updated && !upSeen) {
      upSeen = true;
      // 同梱のリリースノートに題があれば、字幕に 1 文足す（詳しくは設定のアップデートの画面）
      const r = releaseOf(s.updated);
      const title = r?.title ? pick(r.title, A.i18n.lang) : '';
      if (!S.off) showCap(title ? tf('update.doneNotes', { version: s.updated, title }) : tf('update.done', { version: s.updated }), 'ai');
      call(bridge.invoke('update:seen', undefined));
    }
    const kind = upKindOf(s);
    // 同じ札のまま notes が届いたら、吹き出しの文だけ直す（setChip は同じ種類なら作り直さない）
    if (kind === upKind && upChip) noteTip(upChip, kind as string);
    setChip(kind);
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
    updateComments();
    // 実行中のログイン依頼の文も、いまの言葉へ替える
    const ask = S.ask;
    if (ask?.kind === 'login') {
      const prompt = form.querySelector<HTMLElement>('[data-lq]')!;
      const q = loginText(ask);
      replaceText(prompt, () => { prompt.textContent = q; });
    }
    if (!upState) return;
    upChip?.remove(); upChip = null; upKind = null;
    setChip(upKindOf(upState), true);
  };
  addEventListener('albireo:lang', onLang);
  bridge.invoke('update:state', undefined).then((s) => applyUpdate(s)).catch(() => undefined);

  // ---------- 設定（音・言語・大きさ・マイクの既定） ----------
  const offSettings = liveSettings({
    onApply: (s: Settings, first) => {
      if (first) setMuted(!(s.call?.micOnAtStart ?? true), { silent: true });
      const size = s.character?.size || 'm';
      if (document.documentElement.dataset.size !== size) {
        document.documentElement.dataset.size = size;
        requestAnimationFrame(reportHome); // 星の大きさが変わったら、本体へ場所を知らせ直す
      }
      const reduce = s.character?.reduceMotion === true;
      ui.reduce = reduce;
      if (ui.reduce) ui.move(wrap, { scale: 1 });
      chs.forEach((c) => c.setReduce(reduce));
    },
    onLook: () => chs.forEach((c) => c.refreshTheme()),
  });
  // OS の「動きを減らす」を実行中に切り替えたときも、設定を替えたときと同じく星の拡大を戻す（ui.reduce は parts.js が更新する）
  const onReduce = () => { if (ui.reduce) ui.move(wrap, { scale: 1 }); };
  addEventListener('albireo:reduce', onReduce);

  // 経過時間を 1 秒ごとに進める（作業中だけ描き直す）
  const tick = setInterval(() => { if (S.t0 && BUSY.has(S.view)) paintWhere(); }, SECOND);
  // 足した頼みの行の回る輪（更新の確認中と同じ u-spin）
  spinUp(root);

  S.view = '' as CharacterState; // 最初の 1 回は必ず見た目を当てる
  render();
  requestAnimationFrame(reportHome);
  bridge.invoke('win:layout', undefined).then((l) => applyLayout(l)).catch(() => undefined);

  updateComments();
  const notes = startNotesBar(root, mic);
  // 試験の入口（smoke.ts が executeJavaScript で呼ぶ）。人の操作の代わりに状態を作って撮る
  (window as unknown as { __albireoMain: unknown }).__albireoMain = {
    S, setOff, setMuted, reveal, showCap, applyUpdate, recording: notes.onState, stopAll, onBorrow, setAsk, resume, paint,
  };


  return () => {
    observer.disconnect();
    hitObserver.disconnect();
    clearTimeout(intent); clearTimeout(grace); unq();
    removeEventListener('blur', onBlur);
    offComments();
    notes.off();
    scrolls.forEach((s) => s.off());
    offs.forEach((f) => f());
    removeEventListener('albireo:lang', onLang);
    removeEventListener('albireo:reduce', onReduce);
    removeEventListener('keydown', onKey);
    removeEventListener('pointerdown', onListOut, true);
    removeEventListener('keydown', loudOrbFocus, true);
    removeEventListener('pointerdown', loudOrbFocus, true);
    removeEventListener('mousemove', onMove);
    if (moveRaf) { cancelAnimationFrame(moveRaf); moveRaf = 0; }
    document.documentElement.removeEventListener('mouseleave', onLeave);
    offSettings();
    chs.forEach((c) => c.destroy());
    cancelClear(); endBorrow(false); clearInterval(tick);
  };
}
