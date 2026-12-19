// 作業中の画面の直し（承認済みモック agent-ui の 01〜05）の画面写し。tests/shots/agent-ui-shots.mjs が ALBIREO_SMOKE_DIR と
// ALBIREO_AGENT_UI_SHOTS を付けて起動する。撮り方は stop-shots.ts と同じ：メインの窓を不透明度 0・入力は下へ通す形で出し、
// 状態は本物と同じ知らせ（app:state・agent:stream・computer:borrow・computer:ask・content:sent・voice:*）で作り、
// ホバー・押した瞬間・押すは sendInputEvent で窓の中だけに起こす。AI の側だけを差し替える（本物の AI・ブラウザーは呼ばない）。
import { app, BrowserWindow, ipcMain, screen } from 'electron';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IpcEventMap, EventChannel } from '@shared/ipc';
import type { OperatingWhere } from '@shared/app';
import { broadcast } from './ipc/handle';
import { setAppState } from './app-ipc';
import { setMainMode } from './windows/main-window';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** 隠した窓は撮るときにだけ描き直すので、1 枚捨ててから撮る間 */
const REPAINT = 150;
/** 窓を開いた直後・形を替えた後に落ち着くまで */
const LOAD = 1500;
/** 状態を替えてから動きが止まるまで */
const SETTLE = 900;
/** ツールチップが出るまで（--dur-tip の待ちより長く） */
const TIP = 1100;
/** 押した瞬間（ばねの press の途中） */
const PRESS = 90;
/** 経過時間の見本（モックと同じ秒） */
const SEC = 102;
/** モックの TX・T と同じ文（AI が書く title と頼みの一文の例） */
const TX = {
  req: '火曜の 10 時から、会議室を 1 時間とって。',
  cap: 'わかりました。予約のページで、火曜の 10 時を探しますね。',
  capBorrow: '会議室 B が空いていました。予約を確定しますね。',
  open: '予約のページを開く',
  read: '火曜の 10 時の空きを確かめる',
  longer: '10 時から 1 時間空いていて 4 人以上入れる会議室を、ほかの階も含めて探す',
  borrow: '［予約を確定］を押す',
  site: 'rooms.example.com',
  user: 'taro@example.com',
  askCaptcha: '予約の前に、ロボットの確認が出ました。お願いできますか？',
  req5: 'この部屋で、火曜の 10 時から 1 時間とって。',
  cap5: 'わかりました。印の付いた会議室 B を、火曜の 10 時で予約しますね。',
};

async function capture(w: BrowserWindow): Promise<Electron.NativeImage> {
  await w.webContents.capturePage();
  await sleep(REPAINT);
  return w.webContents.capturePage();
}

export async function runAgentUiShots(win: BrowserWindow, dir: string, fixture: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  const tag = `${Math.round(screen.getDisplayMatching(win.getBounds()).scaleFactor * 100)}`;
  const js = <T = unknown>(code: string) => win.webContents.executeJavaScript(code) as Promise<T>;
  const M = 'window.__albireoMain';
  const log: string[] = [`scale=${tag}`];
  const errors: string[] = [];
  win.webContents.on('console-message', (e) => { if (e.level === 'error' && !e.message.includes('fonts.googleapis.com')) errors.push(e.message); });
  const send = <C extends EventChannel>(c: C, p: IpcEventMap[C]) => broadcast(c, p);
  const swap = (channel: string, fn: (...a: unknown[]) => unknown) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, (_e, req) => fn(req)); };
  let turn = 0, running = false;
  const stop = () => {
    if (!running) return;
    running = false;
    send('agent:stream', { type: 'end', turnId: String(turn), text: TX.cap, stopped: true });
    setAppState({ state: 'on', where: null });
  };
  swap('agent:stop', stop);
  swap('computer:stop', () => { stop(); void js(`${M}.onBorrow(null)`); });
  swap('content:send', () => {
    running = true;
    send('agent:stream', { type: 'start', turnId: String(++turn), agentId: 'shots' });
    setAppState({ state: 'thinking', where: null });
    return { turnId: String(turn) };
  });
  // 頼みへの答え：本物は保存して AI の道具に返す。ここは欄を閉じて作業に戻すだけ（値はどこにも残さない）
  swap('computer:answer', () => { void js(`${M}.setAsk(null)`); setAppState({ state: 'thinking', where: null }); return { ok: true }; });
  swap('content:openSent', () => undefined);
  win.webContents.setBackgroundThrottling(false);

  const at = (sec: number) => js(`(() => { const M = ${M}; if (M.S.stopped) M.S.frozen = ${sec}; else M.S.t0 = Date.now() - ${sec} * 1000; M.paint(); })()`);
  const shot = async (name: string) => {
    await at(SEC);
    const img = await capture(win);
    const file = `${name}-${tag}.png`;
    writeFileSync(join(dir, file), img.toPNG());
    log.push(`${file}: ${img.getSize().width}x${img.getSize().height}`);
  };
  const center = async (sel: string) => {
    const c = await js<{ x: number; y: number } | null>(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => !x.closest('[hidden]') && x.getClientRects().length); if (!e) return null;
      const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    if (!c) throw new Error(`見えない: ${sel}`);
    return c;
  };
  const move = (x: number, y: number) => win.webContents.sendInputEvent({ type: 'mouseMove', x, y });
  const away = async () => { move(1, 1); await sleep(SETTLE); };
  const hover = async (sel: string) => { const c = await center(sel); move(c.x, c.y); await sleep(TIP); };
  const pressShot = async (sel: string, name: string) => {
    const c = await center(sel);
    move(c.x, c.y); await sleep(TIP);
    win.webContents.sendInputEvent({ type: 'mouseDown', x: c.x, y: c.y, button: 'left', clickCount: 1 });
    await sleep(PRESS);
    await shot(name);
    move(1, 1);
    win.webContents.sendInputEvent({ type: 'mouseUp', x: 1, y: 1, button: 'left', clickCount: 1 });
    await sleep(SETTLE);
  };
  const click = async (sel: string) => {
    const c = await center(sel);
    move(c.x, c.y);
    win.webContents.sendInputEvent({ type: 'mouseDown', x: c.x, y: c.y, button: 'left', clickCount: 1 });
    win.webContents.sendInputEvent({ type: 'mouseUp', x: c.x, y: c.y, button: 'left', clickCount: 1 });
    await sleep(SETTLE);
  };
  const speak = async (text: string) => {
    broadcast('voice:speaking', { text });
    broadcast('voice:speaking', { text, done: true });
    await sleep(SETTLE);
  };
  const operate = async (where: OperatingWhere, title?: string) => { setAppState({ state: 'operating', where, ...(title ? { title } : {}) }); await sleep(SETTLE); };
  /** 頼みを受けて作業している所まで（字幕は人の頼み → AI の一文） */
  const working = async (req = TX.req, cap = TX.cap) => {
    broadcast('voice:transcript', { text: req, final: true });
    await sleep(SETTLE);
    running = true;
    broadcast('agent:stream', { type: 'start', turnId: String(++turn), agentId: 'shots' });
    setAppState({ state: 'thinking', where: null });
    await sleep(SETTLE);
    if (cap) await speak(cap);
  };
  const reset = async () => {
    running = false;
    await away();
    await js(`(() => { const M = ${M}; M.setAsk(null); M.S.running = false; M.setOff(true, { silent: true }); M.setOff(false, { silent: true }); })()`);
    await js(`${M}.onBorrow(null)`);
    broadcast('content:sent', { pictures: [] });
    setAppState({ state: 'on', where: null });
    await sleep(SETTLE);
  };
  const typeInto = (sel: string, value: string) => js(`(() => { for (const i of document.querySelectorAll(${JSON.stringify(sel)})) { i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input', { bubbles: true })); } })()`);

  // 05 の縮み絵：見本の絵（tests/e2e/content-fixtures の画像）に赤い線を描き、線の周りを切り出す（MainNotes の cropThumb と同じ形）
  const src = `data:image/png;base64,${readFileSync(fixture).toString('base64')}`;
  const thumbs = await js<string[]>(`(async () => {
    const img = new Image(); img.src = ${JSON.stringify(src)}; await img.decode();
    const red = getComputedStyle(document.documentElement).getPropertyValue('--c-danger').trim() || 'red';
    const make = (cx, cy) => {
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      g.strokeStyle = red; g.lineWidth = Math.max(3, c.width / 400);
      g.beginPath(); g.ellipse(c.width * cx, c.height * cy, c.width * 0.08, c.height * 0.12, 0, 0, Math.PI * 2); g.stroke();
      const fw = c.width * 0.4, fh = fw * c.height / c.width;
      const x = Math.min(Math.max(0, c.width * cx - fw / 2), c.width - fw), y = Math.min(Math.max(0, c.height * cy - fh / 2), c.height - fh);
      const o = document.createElement('canvas'); o.height = 176; o.width = Math.round(176 * fw / fh);
      o.getContext('2d').drawImage(c, x, y, fw, fh, 0, 0, o.width, o.height);
      return o.toDataURL('image/png');
    };
    return [make(0.6, 0.3), make(0.3, 0.6), make(0.75, 0.7), make(0.4, 0.25)];
  })()`);
  const pics = (n: number) => thumbs.slice(0, n).map((thumb, i) => ({ path: `shots-${i}.png`, name: `floor-${i + 1}.png`, thumb, comments: i % 2 ? 0 : 1 }));
  /** 05：線を描いて送った頼み（入力欄から送り、送った絵が届く） */
  const sendWithPictures = async (n: number) => {
    await typeInto('[data-inp]', TX.req5);
    await sleep(SETTLE);
    await click('[data-send]');
    broadcast('content:sent', { pictures: pics(n) });
    await sleep(SETTLE);
  };

  try {
    await new Promise<void>((r) => (win.webContents.isLoading() ? win.webContents.once('did-finish-load', () => r()) : r()));
    await sleep(LOAD);
    await js(`${M}.setOff(false, { silent: true }); ${M}.setMuted(false, { silent: true })`);
    for (const theme of ['dark'] as const) {
      await js(`document.body.style.background = 'radial-gradient(90% 80% at 70% 20%, var(--c-desk-1), var(--c-desk-2))'`);
      const p = theme;

      // ---------- 01 札に道具の title ----------
      setMainMode('orb');
      await sleep(LOAD);
      await reset();
      await working();
      await operate('browser', TX.open);
      await shot(`${p}-01-orb-title`);
      await operate('browser', TX.longer);
      await shot(`${p}-01-orb-long`);
      await hover('[data-where]');
      await shot(`${p}-01-orb-long-hover`);
      await away();
      await click('[data-bstop]');
      await away();
      await shot(`${p}-01-orb-stopped`);
      await reset();
      setMainMode('compose');
      await sleep(LOAD);
      await working();
      await operate('browser', TX.read);
      await shot(`${p}-01-panel-title`);
      await operate('browser', TX.longer);
      await hover('[data-where]');
      await shot(`${p}-01-panel-long-hover`);
      await away();

      // ---------- 02 マウスを借りる知らせ（数えない） ----------
      await reset();
      setMainMode('orb');
      await sleep(LOAD);
      await working();
      await speak(TX.capBorrow);
      await operate('app', TX.borrow);
      broadcast('computer:borrow', { phase: 'borrowing' });
      await sleep(SETTLE);
      await shot(`${p}-02-orb-toast-now`);
      await hover('[data-toast-stop]');
      await shot(`${p}-02-orb-toast-hover`);
      await pressShot('[data-toast-stop]', `${p}-02-orb-toast-press`);
      broadcast('computer:borrow', { phase: 'yielded' });
      await sleep(SETTLE);
      await shot(`${p}-02-orb-toast-back`);
      broadcast('computer:borrow', { phase: 'borrowing', again: true });
      await sleep(SETTLE);
      await shot(`${p}-02-orb-toast-again`);

      // ---------- 03 ログイン（預けていないサイトをその場で預けてもらう） ----------
      for (const mode of ['orb', 'compose'] as const) {
        await reset();
        setMainMode(mode);
        await sleep(LOAD);
        await working();
        await operate('loginWait');
        await js(`${M}.setAsk(${JSON.stringify({ kind: 'login', site: TX.site })})`);
        await sleep(SETTLE);
        await shot(`${p}-03-${mode === 'compose' ? 'panel' : mode}-open`);
        await typeInto('[data-lu]', TX.user);
        await typeInto('[data-lp]', 'dummy-pass');
        await sleep(SETTLE);
        await shot(`${p}-03-${mode === 'compose' ? 'panel' : mode}-typed`);
        await hover('[data-lsave]');
        await shot(`${p}-03-${mode === 'compose' ? 'panel' : mode}-save-hover`);
        await pressShot('[data-lsave]', `${p}-03-${mode === 'compose' ? 'panel' : mode}-save-press`);
        if (mode === 'compose') {
          await js(`${M}.setAsk(${JSON.stringify({ kind: 'login', site: TX.site, user: TX.user, failed: true })})`);
          await sleep(SETTLE);
          await shot(`${p}-03-${mode === 'compose' ? 'panel' : mode}-failed`);
        }
        await click('[data-lsave]');
        await away();
        await operate('login');
        await shot(`${p}-03-${mode === 'compose' ? 'panel' : mode}-after`);
      }

      // ---------- 04 ロボットの確認だけを人に渡す ----------
      for (const mode of ['orb', 'compose'] as const) {
        await reset();
        setMainMode(mode);
        await sleep(LOAD);
        await working();
        await operate('handoff');
        await js(`${M}.setAsk(${JSON.stringify({ kind: 'handoff', message: TX.askCaptcha })})`);
        await sleep(SETTLE);
        await shot(`${p}-04-${mode === 'compose' ? 'panel' : mode}-ask`);
        const done = '[data-bdone]';
        await hover(done);
        await shot(`${p}-04-${mode === 'compose' ? 'panel' : mode}-done-hover`);
        await pressShot(done, `${p}-04-${mode === 'compose' ? 'panel' : mode}-done-press`);
        await click(done);
        await away();
        await shot(`${p}-04-${mode === 'compose' ? 'panel' : mode}-after`);
      }

      // ---------- 05 描いた線を頼みの行に残す ----------
      await reset();
      setMainMode('compose');
      await sleep(LOAD);
      await sendWithPictures(1);
      await speak(TX.cap5);
      await operate('browser', TX.open);
      await shot(`${p}-05-panel-sent`);
      await hover('[data-ratt] .att');
      await shot(`${p}-05-panel-thumb-hover`);
      await pressShot('[data-ratt] .att', `${p}-05-panel-thumb-press`);
      await click('[data-bstop]');
      await away();
      await shot(`${p}-05-panel-stopped`);
      await reset();
      await sendWithPictures(4);
      await speak(TX.cap5);
      await operate('browser', TX.open);
      await shot(`${p}-05-panel-many`);
      await hover('[data-ratt] .att-more');
      await shot(`${p}-05-panel-more-hover`);
      await click('[data-ratt] .att-more');
      await move(1, 1);
      await sleep(SETTLE);
      await shot(`${p}-05-panel-list`);
      await js(`dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
      await sleep(SETTLE);
      log.push(`list closed by Esc: ${await js('!document.querySelector(".att-list")')}`);
      await reset();
      setMainMode('orb');
      await sleep(LOAD);
      // 星だけのとき：送った直後の人の頼みの字幕の左に縮み絵（AI の字幕に替わると下げる）
      broadcast('voice:transcript', { text: TX.req5, final: true });
      await sleep(SETTLE);
      broadcast('content:sent', { pictures: pics(1) });
      running = true;
      broadcast('agent:stream', { type: 'start', turnId: String(++turn), agentId: 'shots' });
      setAppState({ state: 'thinking', where: null });
      await sleep(SETTLE);
      await shot(`${p}-05-orb-sent`);
      await speak(TX.cap5);
      log.push(`bubble thumbs after AI caption: ${await js('document.querySelectorAll("[data-batt] .att").length')}`);
      await reset();
    }
    log.push(`errors=${JSON.stringify(errors)}`);
  } catch (e) {
    log.push(`error=${(e as Error).stack}`);
  }
  writeFileSync(join(dir, `shots-${tag}.txt`), log.join('\n') + '\n');
  app.quit();
}
