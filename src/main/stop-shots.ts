// 止める仕組みの画面写し（tests/shots/stop-shots.mjs が ALBIREO_SMOKE_DIR と ALBIREO_STOP_SHOTS を付けて起動する）。
// 煙試験と同じく、メインの窓を不透明度 0・入力は下へ通す形で出し、自前の窓の capturePage だけで撮る（人の窓・OS の入力は触らない）。
// 画面のコードは本番と同じ道を通す：状態は本物と同じ知らせ（app:state・agent:stream・agent:steer・computer:borrow・voice:*）で作り、
// ホバー・押した瞬間・■・［続ける］・送るは sendInputEvent で窓の中だけに起こす。
// AI の側だけを差し替える（agent:stop・agent:resume・content:send・computer:stop。本物の AI は呼ばない）。
// 表示倍率は起動の --force-device-scale-factor で替える（撮った絵の名前に付ける）。
import { app, BrowserWindow, ipcMain, screen } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IpcEventMap, EventChannel } from '@shared/ipc';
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
/** 経過時間の見本（モックの PRE と同じ秒） */
const SEC = { operating: 102, steer: 144, stopped: 151, resumed: 152, borrow: 123 } as const;
/** モックの TX と同じ文 */
const TX = {
  req: '火曜の 10 時から、会議室を 1 時間とって。',
  req2: 'やっぱり水曜にして。',
  cap: 'わかりました。予約のページで、火曜の 10 時を探しますね。',
  capBorrow: '会議室 B が空いていました。予約を確定しますね。',
};
const BORROW_SECONDS = 3;

async function capture(w: BrowserWindow): Promise<Electron.NativeImage> {
  await w.webContents.capturePage();
  await sleep(REPAINT);
  return w.webContents.capturePage();
}

/** AI の側の偽物。止める・続ける・足すに、本物と同じ知らせを返す */
function fakeAgent() {
  const f = { running: false, turn: 0, steer: 0 };
  const send = <C extends EventChannel>(c: C, p: IpcEventMap[C]) => broadcast(c, p);
  const swap = (channel: string, fn: (...a: unknown[]) => unknown) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, (_e, req) => fn(req)); };
  swap('agent:stop', () => {
    if (!f.running) return;
    f.running = false;
    send('agent:stream', { type: 'end', turnId: String(f.turn), text: TX.cap, stopped: true });
    setAppState({ state: 'on', where: null });
  });
  swap('computer:stop', () => send('computer:borrow', { phase: 'cancelled' }));
  swap('agent:resume', () => {
    f.running = true;
    send('agent:stream', { type: 'start', turnId: String(++f.turn), agentId: 'shots' });
    setAppState({ state: 'thinking', where: null });
    return { turnId: String(f.turn) };
  });
  swap('content:send', () => {
    if (f.running) {
      const steer = `s${++f.steer}`;
      send('agent:steer', { id: steer, state: 'pending' });
      return { turnId: String(f.turn), steer };
    }
    f.running = true;
    send('agent:stream', { type: 'start', turnId: String(++f.turn), agentId: 'shots' });
    setAppState({ state: 'thinking', where: null });
    return { turnId: String(f.turn) };
  });
  return f;
}

export async function runStopShots(win: BrowserWindow, dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  // 窓のある画面の表示倍率（--force-device-scale-factor を付けて起動すると、その値）
  const tag = `${Math.round(screen.getDisplayMatching(win.getBounds()).scaleFactor * 100)}`;
  const js = <T = unknown>(code: string) => win.webContents.executeJavaScript(code) as Promise<T>;
  const M = 'window.__albireoMain';
  const log: string[] = [`scale=${tag}`];
  const errors: string[] = [];
  win.webContents.on('console-message', (e) => { if (e.level === 'error' && !e.message.includes('fonts.googleapis.com')) errors.push(e.message); });
  const fake = fakeAgent();
  // 見えない窓（不透明度 0）は描き間引かれ、ばねの動き（語が 1 つずつ出る字幕など）が撮るまで進まない。撮る間だけ切る
  win.webContents.setBackgroundThrottling(false);
  /** 経過時間を見本の秒に合わせる（作業中は始めの時刻、止めた後は止まった秒） */
  const at = (sec: number) => js(`(() => { const M = ${M}; if (M.S.stopped) M.S.frozen = ${sec}; else M.S.t0 = Date.now() - ${sec} * 1000; M.paint(); })()`);
  /** 撮るときの経過時間（見本の秒。0 は合わせない） */
  let want = 0;
  const shot = async (name: string) => {
    if (want) await at(want);
    const img = await capture(win);
    const file = `${name}-${tag}.png`;
    writeFileSync(join(dir, file), img.toPNG());
    log.push(`${file}: ${img.getSize().width}x${img.getSize().height}`);
  };
  const center = async (sel: string) => {
    const c = await js<{ x: number; y: number } | null>(`(() => { const e = document.querySelector('${sel}'); if (!e || e.closest('[hidden]')) return null;
      const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    if (!c) throw new Error(`見えない: ${sel}`);
    return c;
  };
  const move = (x: number, y: number) => win.webContents.sendInputEvent({ type: 'mouseMove', x, y });
  const away = async () => { move(1, 1); await sleep(SETTLE); };
  const hover = async (sel: string) => { const c = await center(sel); move(c.x, c.y); await sleep(TIP); };
  /** 押した瞬間を撮り、外で離す（クリックにしない） */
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
  /** 頼みを受けて裏のブラウザーで操作している所まで */
  const working = async (where: 'browser' | 'app' = 'browser') => {
    // 人の頼み（パネルでは字幕の上に残る）から始める
    broadcast('voice:transcript', { text: TX.req, final: true });
    await sleep(SETTLE);
    fake.running = true;
    broadcast('agent:stream', { type: 'start', turnId: String(++fake.turn), agentId: 'shots' });
    setAppState({ state: 'operating', where });
    await sleep(SETTLE);
    await speak(TX.cap);
  };
  /** 前の場面を消す（止めた後・字幕・知らせ） */
  const reset = async () => {
    fake.running = false;
    await away();
    await js(`(() => { const M = ${M}; M.S.running = false; M.setOff(true, { silent: true }); M.setOff(false, { silent: true }); })()`);
    broadcast('computer:borrow', { phase: 'cancelled' });
    setAppState({ state: 'on', where: null });
    await sleep(SETTLE);
  };

  try {
    await new Promise<void>((r) => (win.webContents.isLoading() ? win.webContents.once('did-finish-load', () => r()) : r()));
    await sleep(LOAD);
    await js(`${M}.setOff(false, { silent: true }); ${M}.setMuted(false, { silent: true })`);
    for (const theme of ['dark', 'light'] as const) {
      await js(`${M}.theme('${theme}'); document.body.style.background = 'radial-gradient(90% 80% at 70% 20%, var(--c-desk-1), var(--c-desk-2))'`);
      const p = `${theme}`;

      // ---------- 星の形（パネルを閉じている）：吹き出しの ■ と経過時間 ----------
      setMainMode('orb');
      await sleep(LOAD);
      await reset();
      await working();
      want = SEC.operating;
      await shot(`${p}-orb-operating`);
      await hover('[data-bstop]');
      want = SEC.operating;
      await shot(`${p}-orb-stop-hover`);
      await pressShot('[data-bstop]', `${p}-orb-stop-press`);
      want = SEC.stopped;
      await click('[data-bstop]');
      await away();
      want = SEC.stopped;
      await shot(`${p}-orb-stopped`);
      await hover('[data-bgo]');
      await shot(`${p}-orb-go-hover`);
      await pressShot('[data-bgo]', `${p}-orb-go-press`);
      await click('[data-bgo]');
      await away();
      want = SEC.resumed;
      await shot(`${p}-orb-resumed`);
      // 声で頼みを足した（星だけのとき）
      await reset();
      await working();
      broadcast('voice:transcript', { text: TX.req2, final: true });
      broadcast('agent:steer', { id: 'v1', state: 'pending' });
      await sleep(SETTLE);
      want = SEC.steer;
      await shot(`${p}-orb-steer`);
      broadcast('agent:steer', { id: 'v1', state: 'delivered' });
      // マウスを借りる知らせ
      await reset();
      await working('app');
      await speak(TX.capBorrow);
      broadcast('computer:borrow', { phase: 'countdown', seconds: BORROW_SECONDS * 2 });
      await sleep(SETTLE);
      want = SEC.borrow;
      await shot(`${p}-orb-toast-count`);
      await hover('[data-toast-stop]');
      await shot(`${p}-orb-toast-hover`);
      await away();
      broadcast('computer:borrow', { phase: 'yielded' });
      await sleep(SETTLE);
      await shot(`${p}-orb-toast-back`);
      broadcast('computer:borrow', { phase: 'countdown', seconds: BORROW_SECONDS * 2, again: true });
      await sleep(SETTLE);
      await shot(`${p}-orb-toast-again`);

      // ---------- パネル：入力欄の ■ と ↑ ----------
      await reset();
      setMainMode('panel');
      await sleep(LOAD);
      await working();
      want = SEC.operating;
      await shot(`${p}-panel-operating`);
      await hover('[data-stop]');
      want = SEC.operating;
      await shot(`${p}-panel-stop-hover`);
      await pressShot('[data-stop]', `${p}-panel-stop-press`);
      await js(`(() => { const i = document.querySelector('.b-composer input, .b-composer textarea'); i.focus(); i.value = ${JSON.stringify(TX.req2)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await sleep(SETTLE);
      await hover('[data-send]');
      await shot(`${p}-panel-typed`);
      await click('[data-send]');
      await away();
      want = SEC.steer;
      await shot(`${p}-panel-steer`);
      broadcast('agent:steer', { id: `s${fake.steer}`, state: 'delivered' });
      await sleep(SETTLE);
      await click('[data-stop]');
      await away();
      want = SEC.stopped;
      await shot(`${p}-panel-stopped`);
      await hover('[data-go]');
      await shot(`${p}-panel-go-hover`);
      await pressShot('[data-go]', `${p}-panel-go-press`);
      await js(`(() => { const i = document.querySelector('.b-composer input, .b-composer textarea'); i.focus(); i.value = ${JSON.stringify(TX.req2)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await sleep(SETTLE);
      await shot(`${p}-panel-stopped-typed`);
      await js(`(() => { const i = document.querySelector('.b-composer input, .b-composer textarea'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); i.blur(); })()`);
      await sleep(SETTLE);
      await click('[data-go]');
      await away();
      want = SEC.resumed;
      await shot(`${p}-panel-resumed`);
      await reset();
    }
    log.push(`errors=${JSON.stringify(errors)}`);
  } catch (e) {
    log.push(`error=${(e as Error).stack}`);
  }
  writeFileSync(join(dir, `shots-${tag}.txt`), log.join('\n') + '\n');
  app.quit();
}
