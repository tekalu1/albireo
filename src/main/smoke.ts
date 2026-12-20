// 起動の煙試験（tests/smoke/launch.mjs が ALBIREO_SMOKE_DIR を付けて起動する）。持ち主：単位 A。
// 1. 状態ごとの見た目を、透明な窓で撮る（docs/shots/A/）。B・C・D はスタブなので、本体から
//    app:state・voice:level・voice:mic・voice:transcript・voice:speaking・computer:borrow をモックの値で流して作る。
// 2. 文字を送って、スタブの返事が字幕に出るのを確かめる（smoke.txt）。
// 撮るのは自前の窓の capturePage だけ。人の前面の窓・OS の入力は触らない。
import { app, BrowserWindow, desktopCapturer, screen } from 'electron';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { SESSION } from './computer/browser';
import { browserConfigFile, stopBrowserDaemon } from './computer/pleiad-host';
import { broadcast, sendTo } from './ipc/handle';
import { setAppState } from './app-ipc';
import { getMainMode, setMainMode } from './windows/main-window';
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
  req: '火曜の 10 時から、会議室を 1 時間とって。',
  ack: 'わかりました。予約のページで、火曜の 10 時を探しますね。',
  done: '取れました。火曜 10 時、会議室 B です。',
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
    await js(`${M}.stopAll(); ${M}.setOff(false, { silent: true }); ${M}.setMuted(false, { silent: true }); ${M}.onBorrow(null)`);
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

    const check = async (test: string) => {
      if (!await js(test)) throw new Error('Failed: ' + test);
    };
    const snap = async (name: string) => { await sleep(800); await shot(shotsA, name); };
    const point = async (star: boolean) => js(`(() => {
      const r = document.querySelector('[data-orb]').getBoundingClientRect();
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: ${star ? 'r.x+r.width/2' : '1'}, clientY: ${star ? 'r.y+r.height/2' : '1'} }));
    })()`);
    const type = (value: string) => js(`(() => { const i = document.querySelector('[data-inp]');
      i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const esc = () => js("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    // 最初のフレームで終点へ飛ばず、途中の透明度を通ることを確認する。
    await check(`(async () => {
      const ui = window.Albireo.ui;
      const el = document.body.appendChild(document.createElement('div'));
      try {
        const animation = ui.show(el);
        let partial = false;
        for (let i = 0; i < 8; i++) {
          await new Promise(requestAnimationFrame);
          const opacity = Number(getComputedStyle(el).opacity);
          if (opacity > 0 && opacity < 1) partial = true;
        }
        await animation;
        return partial && Number(getComputedStyle(el).opacity) === 1;
      } finally { el.remove(); }
    })()`);
    await snap('on');
    await point(true); await sleep(100); await point(false); await sleep(400);
    await check(`!${M}.S.open`);
    await point(true); await snap('hover');
    await check(`${M}.S.open && !document.querySelector('[data-inp]:focus')`);
    if (getMainMode() !== 'orb') throw new Error('hover mode');
    await point(false); await sleep(1100);
    await check(`!${M}.S.open`);
    // 見えない窓の中だけでキーボードの焦点を再現する。
    win.webContents.debugger.attach();
    await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await check("document.querySelector('[data-orb]').matches(':focus-visible')");
    await snap('keyboard');
    await check("document.querySelector('[data-orb]').matches(':focus-visible')");
    if (getMainMode() !== 'compose') throw new Error('Tab mode');
    await check(`${M}.S.open`);
    await js("document.querySelector('[data-orb]').click()");
    await check("!!document.querySelector('[data-inp]:focus')");
    await type(LINES.req);
    await js("document.activeElement.blur()");
    await snap('typing');
    await check(`${M}.S.open`);
    await esc(); await sleep(700);
    await check(`!${M}.S.open && !!document.querySelector('[data-inp]').value`);
    if (getMainMode() !== 'orb') throw new Error('escape mode');
    await type('');
    await point(true); await sleep(800);
    await check(`${M}.S.open`);
    if (getMainMode() !== 'orb') throw new Error('hover mode');
    await js("document.querySelector('[data-inp]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))");
    await point(false);
    if (getMainMode() !== 'compose') throw new Error('hover → input pointerdown');
    await esc(); await sleep(700);
    win.webContents.debugger.detach();
    setAppState({ state: 'listening', where: null });
    await point(true); await sleep(500); await point(false); await sleep(850);
    await check(`${M}.S.open && ${M}.S.view === 'listening'`);
    setAppState({ state: 'on', where: null });
    await sleep(1100);
    await check(`!${M}.S.open`);
    const operate = async (title: string, seconds: number) => {
      setAppState({ state: 'operating', where: 'browser', title });
      await js(`${M}.S.t0 = Date.now() - ${seconds} * 1000; ${M}.paint()`);
    };
    await js(`void ${M}.showCap('${LINES.req}', 'human'); void ${M}.showCap('${LINES.ack}', 'ai')`);
    await operate('予約のページで空きを探す', 104);
    await snap('operating');
    await operate('社内ポータルの会議室予約のページで、火曜 10 時から空いている部屋を探す', 74);
    await snap('long');
    await check("!!document.querySelector('[data-where]').getAttribute('aria-label')");
    await js(`${M}.S.running = true; ${M}.S.t0 = Date.now() - 151000`);
    await esc(); await snap('stopped');
    await check(`${M}.S.stopped`);
    await js(`${M}.S.running = false; void ${M}.showCap('会議室 B が空いていました。予約を確定しますね。', 'ai')`);
    await operate('会議室 B の予約ボタンを押す', 123);
    broadcast('computer:borrow', { phase: 'borrowing' });
    await sleep(600); await snap('borrow');
    await reset();
    setAppState({ state: 'operating', where: 'handoff' });
    await js(`${M}.showCap('', 'human'); ${M}.setAsk({kind:'handoff', message:'ロボットの確認が出ました。チェックを入れたら［終わった］を押してください。'})`);
    await snap('handoff');
    setAppState({ state: 'operating', where: 'loginWait' });
    await js(`${M}.setAsk({kind:'login', site:'rooms.example.com'})`);
    await snap('login');
    await js(`${M}.setAsk(null)`);
    await reset();
    buildMenu('ja').getMenuItemById('power')!.click();
    await snap('off');
    await check(`${M}.S.off`);
    if (buildMenu('en').getMenuItemById('power')?.label !== 'Wake up') throw new Error('wake menu');
    await reset();
    await js(`${M}.reveal(true); ${M}.applyUpdate({enabled:true, phase:'ready', version:'1.2.3'})`);
    await snap('update');
    await js(`${M}.reveal(false); ${M}.applyUpdate({enabled:false})`);
    await sleep(600);
    await js(`${M}.recording({recording:true, elapsedMs:755000, at:Date.now()})`);
    await snap('rec');
    await js(`${M}.recording({recording:false})`);
    await reset();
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
    {
      const theme = 'dark';
      setMainMode('orb'); await reset();
      edges.push(`${theme}-orb:${await edgeCount(win, join(shotsA, `edge-${theme}-orb.png`))}`);
      await turn(LINES.req, LINES.done, `edge-${theme}`);
      await sleep(1200);
      edges.push(`${theme}-bubble:${await edgeCount(win, join(shotsA, `edge-${theme}-bubble.png`))}`);
      await reset();
      setMainMode('compose'); await sleep(1400);
      edges.push(`${theme}-composer:${await edgeCount(win, join(shotsA, `edge-${theme}-composer.png`))}`);
      broadcast('computer:borrow', { phase: 'borrowing' });
      setAppState({ state: 'operating', where: 'mouse' });
      await sleep(1200);
      edges.push(`${theme}-composer-borrow:${await edgeCount(win, join(shotsA, `edge-${theme}-composer-borrow.png`))}`);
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
    buildMenu('ja').getMenuItemById('talk')!.click();
    await sleep(1200);
    await check("document.activeElement === document.querySelector('[data-inp]')");
    await shot(dir, '02-composer');
    const typed = await js<boolean>(`(() => {
      const i = document.querySelector('[data-inp]'); if (!i) return false;
      i.value = 'こんにちは'; i.form.requestSubmit(); return true; })()`);
    log.push(`typed=${typed}`);
    let cap = '';
    // 返事（鍵があれば本物、無ければ「キーがまだありません」）が AI の字幕で出るまで待つ
    for (let i = 0; i < 100 && !cap; i++) {
      await sleep(150);
      cap = await js<string>(`(() => { const c = document.querySelector('.bubble [data-cap]');
        return c && c.dataset.who === 'ai' ? c.textContent || '' : ''; })()`);
    }
    log.push(`caption=${cap}`);
    await sleep(500);
    await shot(dir, '03-reply');
    const hasCanvas = await js<boolean>(`!!document.querySelector('.b-orb canvas')?.getContext`);
    log.push(`canvas=${hasCanvas}`);
    // トレイ・星の右クリックのメニュー（日本語・マイクが入っている／英語・マイクを切った後）
    // OS のメニューは画面に出さないと撮れない。人の画面に窓を出してよいとき（ALBIREO_SMOKE_SCREEN=1）だけ撮る
    setMainMode('orb');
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
    // 文字送信で起動した試験用ブラウザーの常駐プロセスだけを終了する。
    await stopBrowserDaemon(dirname(browserConfigFile(app.getPath('userData'), SESSION))).catch(() => undefined);
    // メニューの「Albireo を終了」と同じ道（stop-all → app.quit）で終える。launch.mjs がプロセスの残りを見る
    const quit = buildMenu('ja').getMenuItemById('quit');
    if (quit) quit.click(); else app.exit(0);
  }
}
