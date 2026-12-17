// 起動の煙試験（tests/smoke/launch.mjs が ALBIREO_SMOKE_DIR を付けて起動する）。持ち主：単位 A。
// 1. 状態ごとの見た目を、ダーク・ライトで撮る（docs/shots/A/）。B・C・D はスタブなので、本体から
//    app:state・voice:level・voice:mic・voice:transcript・voice:speaking・computer:borrow をモックの値で流して作る。
// 2. 文字を送って、スタブの返事が字幕に出るのを確かめる（smoke.txt）。
// 撮るのは自前の窓の capturePage だけ。人の前面の窓・OS の入力は触らない。
import { app, BrowserWindow, desktopCapturer, screen } from 'electron';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { broadcast, sendTo } from './ipc/handle';
import { setAppState } from './app-ipc';
import { loadSettings } from './store/settings';
import { setMainMode } from './windows/main-window';
import { buildMenu, trayIconLoaded, trayPreview } from './windows/tray';
import { ensurePageWindow } from './settings/windows';

/**
 * トレイのアイコンの見本：本物のタスクバーは人の画面なので撮らず、Windows 11 のタスクバーの色（ライト・ダーク）の
 * 自前の窓に、トレイに渡すのと同じ画像を置いて撮る。上の段は実寸（この画面の倍率で OS が選ぶ大きさ）、
 * 下の段は倍率ごとの画像を 4 倍の画素のまま拡大。Mac のテンプレートは、OS が色を付ける形（ライトは黒・ダークは白）で並べる。
 */
async function trayShot(to: string, name: string): Promise<string> {
  const sf = screen.getPrimaryDisplay().scaleFactor;
  const { win, mac } = trayPreview();
  if (!win.length) return 'no-ico-frames';
  // 実寸：この画面の倍率で Windows が選ぶ大きさ（16 × 倍率に一番近い、それ以上のもの）を 16px の枠に置く
  const pick = win.find((f) => f.px >= Math.round(16 * sf)) ?? win[win.length - 1];
  const bars = [{ label: 'ライト', bg: '#eeeeee', fg: '#1a1a1a', mac: '' }, { label: 'ダーク', bg: '#1c1c1c', fg: '#f3f3f3', mac: 'filter:invert(1)' }];
  const zoom = (src: string, px: number, css = '') => `<img src="${src}" style="image-rendering:pixelated;width:${px * 2}px;height:${px * 2}px;flex:none;${css}">`;
  const html = `<body style="margin:0;overflow:hidden;white-space:nowrap;font:12px 'Segoe UI','Yu Gothic UI',sans-serif">${bars.map((b) => `
    <div style="background:${b.bg};color:${b.fg};padding:10px 14px;display:flex;gap:14px;align-items:center">
      <b style="width:44px">${b.label}</b>
      <span>実寸 ×${sf}</span><img src="${pick.url}" style="width:16px;height:16px">
      <span>Mac</span><img src="${mac[1]}" style="width:16px;height:16px;${b.mac}">
      ${win.map((f) => `<span>${f.px}</span>${zoom(f.url, f.px)}`).join('')}
      <span>Mac 16・32</span>${zoom(mac[0], 16, b.mac)}${zoom(mac[1], 32, b.mac)}
    </div>`).join('')}</body>`;
  const w = new BrowserWindow({ width: 900, height: 280, frame: false, resizable: false, focusable: false, skipTaskbar: true, show: false, backgroundColor: '#ffffff' });
  try {
    await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    await sleep(500); // 画面には出さず、隠したまま撮る
    writeFileSync(join(to, `${name}.png`), (await w.webContents.capturePage()).toPNG());
    return 'ok';
  } finally {
    w.destroy();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 隠した窓は撮るときにだけ描き直すので、最初の 1 枚は前の絵のことがある。1 枚捨ててから撮る */
async function capture(w: BrowserWindow): Promise<Electron.NativeImage> {
  await w.webContents.capturePage();
  await sleep(150);
  return w.webContents.capturePage();
}

/**
 * 透明な窓の外周（いちばん外の 1 画素の輪）で、アルファが 0 でない画素の数。0 なら影は窓の中で消えきっていて、
 * 窓の端で四角く切れていない。画面には出さず、隠した窓の capturePage で数える。
 */
async function edgeCount(w: BrowserWindow, save?: string): Promise<string> {
  const img = await capture(w);
  if (save) writeFileSync(save, img.toPNG());
  const { width, height } = img.getSize();
  if (!width || !height) return 'empty';
  const bmp = img.toBitmap(); // BGRA
  let n = 0;
  const side = { t: 0, b: 0, l: 0, r: 0 };
  const at = (x: number, y: number, s: keyof typeof side) => { if (bmp[(y * width + x) * 4 + 3] > 0) { n++; side[s]++; } };
  for (let x = 0; x < width; x++) { at(x, 0, 't'); at(x, height - 1, 'b'); }
  for (let y = 1; y < height - 1; y++) { at(0, y, 'l'); at(width - 1, y, 'r'); }
  const where = n ? `(${Object.entries(side).filter(([, v]) => v).map(([k, v]) => k + v).join(',')})` : '';
  return `${n}/${2 * (width + height) - 4}${where}`;
}

/**
 * トレイ・星のメニュー（OS のメニュー）を撮る。capturePage では写らないので、自前の不透明な下地の窓の上に
 * メニューを出し、画面の写しから下地の四角だけを切り出す（人の窓の中身は写さない）。OS の入力は使わない。
 */
async function menuShot(to: string, name: string, lang: 'ja' | 'en'): Promise<string> {
  const d = screen.getPrimaryDisplay();
  const wa = d.workArea;
  const size = { width: 320, height: 280 };
  const bg = new BrowserWindow({
    x: Math.round(wa.x + (wa.width - size.width) / 2), y: Math.round(wa.y + (wa.height - size.height) / 2), ...size,
    frame: false, resizable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, show: false, backgroundColor: '#1b1d22',
  });
  try {
    await bg.loadURL('data:text/html,<body style="margin:0;background:%231b1d22"></body>');
    bg.showInactive();
    await sleep(300);
    const menu = buildMenu(lang);
    menu.popup({ window: bg, x: 16, y: 16 });
    await sleep(700);
    const sf = d.scaleFactor;
    const src = (await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.round(d.size.width * sf), height: Math.round(d.size.height * sf) } }))
      .find((s) => s.display_id === String(d.id));
    menu.closePopup(bg);
    if (!src) return 'no-screen';
    const b = bg.getBounds();
    const img = src.thumbnail.crop({
      x: Math.round((b.x - d.bounds.x) * sf), y: Math.round((b.y - d.bounds.y) * sf),
      width: Math.round(b.width * sf), height: Math.round(b.height * sf),
    });
    writeFileSync(join(to, `${name}.png`), img.toPNG());
    return 'ok';
  } finally {
    bg.destroy();
  }
}

const LINES = {
  req: '来週の火曜の 10 時に、会議室を 1 時間とっておいて。',
  ack: 'わかりました。予約のページで、火曜の 10 時を探しますね。',
  done: '取れました。火曜 10 時、会議室 B です。',
  long: '取れました。火曜 10 時から 11 時まで、会議室 B です。予約のページでは 10 時の枠が会議室 A と B の 2 つ空いていましたが、A は前の会議が延びることが多いと注意書きがあったので B にしています。'
    + '確認のメールが届いていて、件名は「会議室のご予約」です。参加する人を足すときは、メールの中の「予約を変える」から入れます。'
    + '前の日の 17 時までなら、取り消しても料金はかかりません。カレンダーにも同じ時間で入れておきました。ほかに、資料の印刷やプロジェクターの予約も要りますか。',
};

export async function runSmoke(win: BrowserWindow, dir: string): Promise<void> {
  const shotsA = resolve(dir, '..', 'A');
  rmSync(shotsA, { recursive: true, force: true });
  mkdirSync(shotsA, { recursive: true });
  const js = <T = unknown>(code: string) => win.webContents.executeJavaScript(code) as Promise<T>;
  const M = 'window.__albireoMain';
  const shot = async (to: string, name: string) => writeFileSync(join(to, `${name}.png`), (await capture(win)).toPNG());
  const log: string[] = [];
  /** 状態を作る前に、待機・星の形に戻す */
  const reset = async () => {
    await js(`${M}.stopAll(); ${M}.setOff(false, { silent: true }); ${M}.setMuted(false, { silent: true }); ${M}.onBorrow('cancelled')`);
    setAppState({ state: 'on', where: null });
    broadcast('voice:level', { level: 0 });
    broadcast('voice:mic', { level: 0 });
    await sleep(900);
  };
  /** 話している途中の字幕（何語目まで話したか）と口の開き */
  const speaking = async (text: string, word: number, level: number) => {
    broadcast('voice:speaking', { text });
    await sleep(120);
    broadcast('voice:speaking', { text, wordIndex: word });
    broadcast('voice:level', { level });
  };
  try {
    await new Promise<void>((r) => (win.webContents.isLoading() ? win.webContents.once('did-finish-load', () => r()) : r()));
    await sleep(1500);
    await shot(dir, '01-orb');

    for (const theme of ['dark', 'light'] as const) {
      // 撮るときだけ、後ろに机（モックの .desk と同じ色）を敷く。製品の窓は透明のまま
      await js(`${M}.theme('${theme}'); document.body.style.background = 'radial-gradient(90% 80% at 70% 20%, var(--c-desk-1), var(--c-desk-2))'`);
      const p = (n: string) => `${theme}-${n}`;

      // --- 星の形 ---
      setMainMode('orb'); await reset();
      await shot(shotsA, p('orb-on'));
      setAppState({ state: 'operating', where: 'browser' });
      await speaking(LINES.ack, 4, 0.5);
      await sleep(900);
      await shot(shotsA, p('orb-operating'));
      broadcast('computer:borrow', { phase: 'countdown', seconds: 3 });
      setAppState({ state: 'operating', where: 'mouse' });
      await sleep(1200);
      await shot(shotsA, p('orb-borrow'));
      broadcast('computer:borrow', { phase: 'returned' });
      await sleep(400);
      await shot(shotsA, p('orb-borrow-back'));

      // --- 開いた画面：状態 7 つ ---
      await reset();
      setMainMode('panel');
      await sleep(1400);
      await shot(shotsA, p('panel-on'));

      setAppState({ state: 'listening', where: null });
      broadcast('voice:transcript', { text: LINES.req.slice(0, 14), final: false });
      broadcast('voice:mic', { level: 0.7 });
      await sleep(250);
      broadcast('voice:transcript', { text: LINES.req, final: false });
      broadcast('voice:mic', { level: 0.6 });
      await sleep(900);
      await shot(shotsA, p('panel-listening'));

      broadcast('voice:mic', { level: 0 });
      broadcast('voice:transcript', { text: LINES.req, final: true });
      setAppState({ state: 'thinking', where: null });
      await sleep(900);
      await shot(shotsA, p('panel-thinking'));

      setAppState({ state: 'operating', where: 'browser' });
      await speaking(LINES.ack, 3, 0.55);
      await sleep(900);
      await shot(shotsA, p('panel-operating'));

      setAppState({ state: 'speaking', where: null });
      await speaking(LINES.done, 3, 0.7);
      await sleep(900);
      await shot(shotsA, p('panel-speaking'));

      await reset();
      await js(`${M}.setMuted(true, { silent: true })`);
      await sleep(900);
      await shot(shotsA, p('panel-muted'));

      await js(`${M}.setMuted(false, { silent: true }); ${M}.setOff(true, { silent: true })`);
      await sleep(1200);
      await shot(shotsA, p('panel-off'));
      await js(`${M}.setOff(false, { silent: true })`);
      await sleep(600);

      broadcast('computer:borrow', { phase: 'countdown', seconds: 3 });
      setAppState({ state: 'operating', where: 'mouse' });
      await sleep(1200);
      await shot(shotsA, p('panel-borrow'));
      await reset();
    }

    // --- ホバー・押したとき・フォーカス（ダーク）。入力は自前の窓の webContents にだけ送る ---
    await js(`${M}.theme('dark')`);
    const center = (sel: string) => js<{ x: number; y: number }>(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    const move = (x: number, y: number) => win.webContents.sendInputEvent({ type: 'mouseMove', x, y });
    const down = (x: number, y: number) => win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    const up = (x: number, y: number) => win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    setMainMode('orb'); await reset();
    let c = await center('[data-orb]');
    move(c.x, c.y); await sleep(700);
    await shot(shotsA, 'ix-orb-hover');
    down(c.x, c.y); await sleep(300);
    await shot(shotsA, 'ix-orb-press');
    up(2, 2); move(2, 2); await sleep(400);
    await js(`document.activeElement?.blur(); document.querySelector('[data-orb]').focus({ focusVisible: true })`); await sleep(400);
    await shot(shotsA, 'ix-orb-focus');
    setMainMode('panel'); await sleep(1400);
    c = await center('[data-mic]');
    move(c.x, c.y); await sleep(500);
    await shot(shotsA, 'ix-panel-mic-hover');
    c = await center('[data-char]');
    move(c.x, c.y); await sleep(500);
    await shot(shotsA, 'ix-panel-char-hover');
    down(c.x, c.y); await sleep(300);
    await shot(shotsA, 'ix-panel-char-press');
    up(2, 2); move(2, 2); await sleep(400);
    await js(`document.activeElement?.blur(); document.querySelector('[data-char]').focus({ focusVisible: true })`); await sleep(400);
    await shot(shotsA, 'ix-panel-char-focus');
    await js(`document.activeElement?.blur(); document.querySelector('[data-settings]').focus({ focusVisible: true })`); await sleep(400);
    await shot(shotsA, 'ix-panel-settings-focus');
    await js(`(() => { const i = document.querySelector('[data-inp]'); i.focus(); i.value = '会議室を'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(500);
    await shot(shotsA, 'ix-panel-typing');
    await js(`(() => { const i = document.querySelector('[data-inp]'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    setMainMode('orb'); await reset();

    // --- 設定の見た目の色・名前・大きさがその場で効く／オンボーディングの後の挨拶／コンテンツの窓が出るときの星 ---
    // 保存はしない（この窓へだけ settings:changed を送り、最後に本物の設定を送り直す）
    const real = loadSettings();
    sendTo(win, 'settings:changed', { ...real, character: { ...real.character, look: 'plat', name: 'ベガ', size: 'l' } });
    await sleep(900);
    await shot(shotsA, 'set-orb-platinum-l');
    sendTo(win, 'win:greet', { again: false });
    await sleep(1400);
    await shot(shotsA, 'set-orb-greet');
    setMainMode('panel'); await sleep(1400);
    await shot(shotsA, 'set-panel-platinum-name');
    sendTo(win, 'settings:changed', { ...real, character: { ...real.character, look: 'amber', size: 's' } });
    setMainMode('orb'); await reset();
    sendTo(win, 'win:contentFx', { kind: 'emerge', left: 1 });
    await sleep(500);
    await shot(shotsA, 'set-orb-amber-s-emerge');
    sendTo(win, 'win:contentFx', { kind: 'retract', left: 0 });
    sendTo(win, 'settings:changed', real);
    await sleep(600); await reset();

    // --- 返事が残る：パネルは直前の 1 往復を次の頼みまで残す（長ければ欄の中でスクロール）／星は吹き出しで出す ---
    /** 声の頼み → 考える → 話す → 待機 までを流す（返事の全文は agent:stream の end で届く） */
    const turn = async (req: string, reply: string, id: string) => {
      broadcast('voice:transcript', { text: req, final: true });
      setAppState({ state: 'thinking', where: null });
      broadcast('agent:stream', { type: 'start', turnId: id, agentId: '' });
      await sleep(400);
      setAppState({ state: 'speaking', where: null });
      const first = reply.split('。')[0] + '。';
      await speaking(first, 2, 0.6);
      await sleep(300);
      broadcast('voice:speaking', { text: first, done: true });
      broadcast('agent:stream', { type: 'end', turnId: id, text: reply });
      setAppState({ state: 'on', where: null });
      broadcast('voice:level', { level: 0 });
    };
    setMainMode('panel'); await reset(); await sleep(600);
    await turn(LINES.req, LINES.long, 'smoke-1');
    await sleep(3000); // 星だけなら消える時間を過ぎても、パネルでは残る
    await shot(shotsA, 'reply-panel-kept');
    await js(`(() => { const l = document.querySelector('[data-log]'); l.scrollTop = l.scrollHeight; })()`);
    await sleep(500);
    await shot(shotsA, 'reply-panel-scroll');
    // 作業中に文字を入れると、送るボタンが「今の作業を止めて送る」になる
    setAppState({ state: 'operating', where: 'browser' });
    await speaking(LINES.ack, 3, 0.5);
    await js(`(() => { const i = document.querySelector('[data-inp]'); i.focus(); i.value = 'やっぱり 11 時にして'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(400);
    c = await center('[data-send]');
    move(c.x, c.y); await sleep(900);
    await shot(shotsA, 'busy-send');
    move(2, 2);
    await js(`(() => { const i = document.querySelector('[data-inp]'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); i.blur(); })()`);
    setMainMode('orb'); await reset();
    await turn(LINES.req, LINES.done, 'smoke-2');
    await sleep(1200);
    await shot(shotsA, 'reply-orb-bubble');
    // 次の頼みが始まったら、前の返事の字幕は作業の間に出さない（読み上げを止めた知らせが後から来ても出し直さない）。
    // 待ちの時間は置かず、知らせが画面に届いた・待機に戻ったのを見てから字幕を読む
    const old = LINES.done.split('。')[0];
    await js(`void (window.__stale = new Promise((r) => { const off = window.albireo.on('voice:speaking', (e) => {
      if (e.done) { off(); requestAnimationFrame(() => r(${M}.S.cap?.text ?? '')); } }); }))`);
    broadcast('agent:stream', { type: 'start', turnId: 'smoke-next', agentId: '' });
    setAppState({ state: 'operating', where: 'app' });
    broadcast('voice:speaking', { text: old + '。', done: true });
    log.push(`stale-reply=${(await js<string>('window.__stale')).includes(old)}`);
    broadcast('agent:stream', { type: 'end', turnId: 'smoke-next', text: '' });
    setAppState({ state: 'on', where: null });
    const idle = await js<string>(`new Promise((r) => { const t = () => (${M}.S.view === 'on' ? r(${M}.S.cap?.text ?? '') : requestAnimationFrame(t)); t(); })`);
    log.push(`stale-reply-after=${idle.includes(old)}`);
    await reset();

    // --- 影が窓の端で切れていない：机を敷かない透明のまま、窓の外周の画素がすべてアルファ 0 か ---
    await js(`document.body.style.background = ''`);
    const edges: string[] = [];
    for (const theme of ['dark', 'light'] as const) {
      await js(`${M}.theme('${theme}')`);
      setMainMode('orb'); await reset();
      edges.push(`${theme}-orb:${await edgeCount(win, join(shotsA, `edge-${theme}-orb.png`))}`);
      await turn(LINES.req, LINES.done, `edge-${theme}`);
      await sleep(1200);
      edges.push(`${theme}-bubble:${await edgeCount(win, join(shotsA, `edge-${theme}-bubble.png`))}`);
      await reset();
      setMainMode('panel'); await sleep(1400);
      edges.push(`${theme}-panel:${await edgeCount(win, join(shotsA, `edge-${theme}-panel.png`))}`);
      broadcast('computer:borrow', { phase: 'countdown', seconds: 3 });
      setAppState({ state: 'operating', where: 'mouse' });
      await sleep(1200);
      edges.push(`${theme}-panel-borrow:${await edgeCount(win, join(shotsA, `edge-${theme}-panel-borrow.png`))}`);
      broadcast('computer:borrow', { phase: 'returned' });
      setMainMode('orb'); await reset();
    }
    // 設定の板（F の窓。煙試験では画面に出さない）
    const sheet = ensurePageWindow('settings');
    await sleep(2500);
    edges.push(`settings:${await edgeCount(sheet, join(shotsA, `edge-settings.png`))}`);
    sheet.destroy();
    log.push(`edge=${edges.join(' ')}`);
    log.push(`edge-ok=${edges.every((e) => e.split(':')[1].startsWith('0/'))}`);

    // --- 文字を送って、スタブの返事が字幕に出る ---
    await js(`${M}.theme('dark'); document.body.style.background = ''`);
    setMainMode('panel');
    await sleep(1200);
    await shot(dir, '02-panel');
    const typed = await js<boolean>(`(() => {
      const i = document.querySelector('.panel input'); if (!i) return false;
      i.value = 'こんにちは'; i.form.requestSubmit(); return true; })()`);
    log.push(`typed=${typed}`);
    let cap = '';
    // 返事（鍵があれば本物、無ければ「キーがまだありません」）が AI の字幕で出るまで待つ
    for (let i = 0; i < 100 && !cap; i++) {
      await sleep(150);
      cap = await js<string>(`(() => { const c = document.querySelector('.panel .b-caption');
        return c && c.dataset.who === 'ai' ? c.textContent || '' : ''; })()`);
    }
    log.push(`caption=${cap}`);
    await sleep(500);
    await shot(dir, '03-reply');
    const hasCanvas = await js<boolean>(`!!document.querySelector('.panel canvas')?.getContext`);
    log.push(`canvas=${hasCanvas}`);
    // トレイ・星の右クリックのメニュー（日本語・マイクが入っている／英語・マイクを切った後）
    // OS のメニューは画面に出さないと撮れない。人の画面に窓を出してよいとき（ALBIREO_SMOKE_SCREEN=1）だけ撮る
    await js(`${M}.setPanel(false)`);
    await sleep(600);
    const onScreen = process.env.ALBIREO_SMOKE_SCREEN === '1';
    log.push(`menu-ja=${onScreen ? await menuShot(shotsA, 'tray-menu', 'ja') : 'skip'}`);
    await js(`${M}.setMuted(true, { silent: true })`);
    await sleep(200);
    log.push(`menu-en=${onScreen ? await menuShot(shotsA, 'tray-menu-en-muted', 'en') : 'skip'}`);
    log.push(`tray-icon=${trayIconLoaded()}`);
    log.push(`tray-taskbar=${await trayShot(shotsA, 'tray-icon-taskbar')}`);
    log.push('quit=menu');
    writeFileSync(join(dir, 'smoke.txt'), log.join('\n') + '\n');
  } catch (e) {
    writeFileSync(join(dir, 'smoke.txt'), `error=${(e as Error).stack}\n`);
  } finally {
    // メニューの「Albireo を終了」と同じ道（stop-all → app.quit）で終える。launch.mjs がプロセスの残りを見る
    const quit = buildMenu('ja').getMenuItemById('quit');
    if (quit) quit.click(); else app.exit(0);
  }
}
