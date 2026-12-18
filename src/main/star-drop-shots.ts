// 星へドロップした添付（承認済み 2026-12-19）の画面写しと、本体の添付の受け渡しの確かめ。
// tests/shots/star-drop-shots.mjs が ALBIREO_SMOKE_DIR と ALBIREO_STAR_DROP_SHOTS を付けて起動する。
// 撮り方は agent-ui-shots.ts と同じ：メインの窓を不透明度 0・入力は下へ通す形で出し、状態は本物の IPC（attach:add）で作る。
// 本物の AI は呼ばない（送ったときの記録と content:sent だけを確かめ、返事は待たない）。
import { app, BrowserWindow, screen } from 'electron';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setMainMode } from './windows/main-window';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const REPAINT = 150;
const LOAD = 1500;
const SETTLE = 700;
/** 押す前の間・状態の間・送ったあとの記録が届くまでの間（画面写しのための待ち） */
const CLICK_HOVER = 80;
const BEAT = 200;
const HOVER_WAIT = 250;
const SEND_WAIT = 600;
const AFTER_CLOSE = 300;
/** 1 つずつ順に星へ吸い込まれて消えきるまでの待ち（--dur-orbit-stagger × 2 ＋ --dur-orbit-in ＋ 余白） */
const ABSORB_WAIT = 1100;

async function capture(w: BrowserWindow): Promise<Electron.NativeImage> {
  await w.webContents.capturePage();
  await sleep(REPAINT);
  return w.webContents.capturePage();
}

export async function runStarDropShots(win: BrowserWindow, dir: string, fixture: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  const tag = `${Math.round(screen.getDisplayMatching(win.getBounds()).scaleFactor * 100)}`;
  const js = <T = unknown>(code: string) => win.webContents.executeJavaScript(code) as Promise<T>;
  const log: string[] = [`scale=${tag}`];
  const errors: string[] = [];
  win.webContents.on('console-message', (e) => { if (e.level === 'error' && !e.message.includes('fonts.googleapis.com')) errors.push(e.message); });
  win.webContents.setBackgroundThrottling(false);
  const shot = async (name: string) => {
    const img = await capture(win);
    const file = `${name}-${tag}.png`;
    writeFileSync(join(dir, file), img.toPNG());
    log.push(`${file}: ${img.getSize().width}x${img.getSize().height}`);
  };
  const sales = readFileSync(fixture);
  const salesUrl = `data:image/png;base64,${sales.toString('base64')}`;
  const notes = join(app.getAppPath(), 'tests/e2e/content-fixtures/notes.md');
  const move = (x: number, y: number) => win.webContents.sendInputEvent({ type: 'mouseMove', x, y });
  const clickAt = async (x: number, y: number) => {
    move(x, y); await sleep(CLICK_HOVER);
    win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    await sleep(SETTLE);
  };

  try {
    await new Promise<void>((r) => (win.webContents.isLoading() ? win.webContents.once('did-finish-load', () => r()) : r()));
    await sleep(LOAD);
    await js(`window.albireo.on('content:sent', (p) => { (window.__sent ??= []).push(p); }); window.__albireoMain.attachPreview('img1', ${JSON.stringify(salesUrl)});`);
    log.push(`pathForFile=${await js<string>('typeof window.albireo.pathForFile')}`);
    for (const theme of ['dark', 'light'] as const) {
      await js(`window.__albireoMain.theme('${theme}'); document.body.style.background = 'radial-gradient(90% 80% at 70% 20%, var(--c-desk-1), var(--c-desk-2))'`);
      setMainMode('orb');
      await sleep(SETTLE);
      // 添付の無いパネル（モックの星の絵を、実装のキャラに合わせて切り出すための画面写し）
      setMainMode('panel');
      await sleep(SETTLE);
      await shot(`${theme}-panel-empty`);
      setMainMode('orb');
      await sleep(SETTLE);
      // 星へ文字を引いてきている間（hot）と、落としたとき（選択したテキストの惑星）
      await js(`(() => {
        const r = document.querySelector('[data-orb]').getBoundingClientRect();
        const dt = new DataTransfer(); dt.setData('text/plain', '選択したテキストの見本');
        window.__dt = dt;
        window.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      })()`);
      await sleep(BEAT);
      log.push(`${theme}-drop-hot=${JSON.stringify(await js(`(() => { const o = document.querySelector('[data-orbit]'); return { drop: document.querySelector('.shell').dataset.drop ?? null, hot: o.classList.contains('hot') }; })()`))}`);
      if (theme === 'dark') await shot('dark-orb-drop-hot');
      await js(`(() => {
        const r = document.querySelector('[data-orb]').getBoundingClientRect();
        window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.__dt, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      })()`);
      await sleep(BEAT);
      // macOS は本体（main-window.ts の pollPointer）がドロップを受け、画面の drop では添付しない（二重防止）。
      // 煙試験では本体が受けたのと同じ受け渡しを IPC で起こす
      if (process.platform === 'darwin') {
        const ignored = await js<{ pending: unknown[] }>(`window.albireo.invoke('attach:list', undefined)`);
        log.push(`${theme}-renderer-drop-ignored=${ignored.pending.length === 0}`);
        await js(`window.albireo.invoke('attach:add', { files: [], texts: [{ id: 'drop1', text: '選択したテキストの見本' }] })`);
      }
      await sleep(SETTLE);
      log.push(`${theme}-after-drop=${JSON.stringify(await js(`(async () => ({ list: await window.albireo.invoke('attach:list', undefined), planets: document.querySelectorAll('[data-orbit] .planet').length }))()`))}`);
      // 惑星にホバーで止まり、名前と × が出る。押すと外れる
      const c = await js<{ x: number; y: number }>(`(() => { const r = document.querySelector('[data-orbit] .planet').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      move(c.x, c.y);
      await sleep(HOVER_WAIT);
      log.push(`${theme}-planet-hover=${JSON.stringify(await js(`(() => { const p = document.querySelector('[data-orbit] .planet'); return { tip: getComputedStyle(p.querySelector('.ptip')).display, px: getComputedStyle(p.querySelector('.px')).display }; })()`))}`);
      if (theme === 'dark') await shot('dark-orb-planet-hover');
      await clickAt(c.x, c.y);
      log.push(`${theme}-after-remove=${JSON.stringify(await js(`window.albireo.invoke('attach:list', undefined)`))}`);
      move(1, 1);
      await sleep(BEAT);
      // 1 件（ファイル）
      await js(`window.albireo.invoke('attach:add', { files: [{ id: 'doc1', path: ${JSON.stringify(notes)} }], texts: [] })`);
      await sleep(SETTLE);
      await shot(`${theme}-orb-one`);
      // 3 件（画像・ファイル・選択したテキスト）
      await js(`window.albireo.invoke('attach:add', { files: [{ id: 'img1', path: ${JSON.stringify(fixture)} }], texts: [{ id: 'txt1', text: '合計は 12,480 万円（前年同期 11,140 万円）' }] })`);
      await sleep(SETTLE);
      await shot(`${theme}-orb-three`);
      // 開いた画面（入力欄の上に添付）。惑星の軌道はパネルの星の箱（.charwrap）へ移り、輪も出る
      setMainMode('panel');
      await sleep(SETTLE);
      log.push(`${theme}-panel-orbit=${JSON.stringify(await js(`(() => { const o = document.querySelector('[data-charwrap] [data-orbit]'); return { moved: !!o, planets: o ? o.querySelectorAll('.planet').length : 0, ring: o ? getComputedStyle(o.querySelector('.orbit-ring')).opacity : null }; })()`))}`);
      await shot(`${theme}-panel-pending`);
      // モックの星の絵を実装のキャラに合わせるための切り出し用（惑星だけ隠したパネル）
      await js(`document.querySelector('[data-orbit]').style.visibility = 'hidden'`);
      await shot(`${theme}-panel-pending-clean`);
      await js(`document.querySelector('[data-orbit]').style.visibility = ''`);
      // 送る：本体が添付を頼みに足し、content:sent に載せる。AI は呼ばれない設定なので失敗するが、返事を片付けるまで used の惑星は残る
      await js(`(() => { const i = document.querySelector('[data-inp]'); i.value = 'これについて教えて'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await sleep(BEAT);
      await shot(`${theme}-panel-typed`);
      const sent = await js<unknown>(`(async () => {
        const before = await window.albireo.invoke('attach:list', undefined);
        document.querySelector('[data-compose], [data-comp]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, ${SEND_WAIT}));
        const after = await window.albireo.invoke('attach:list', undefined);
        const history = await window.albireo.invoke('agent:history', undefined);
        const planets = document.querySelectorAll('[data-charwrap] [data-orbit] .planet').length;
        return { before, after, planets, sent: (window.__sent ?? []).map((p) => p.pictures.map((x) => ({ name: x.name, kind: x.kind, thumb: !!x.thumb }))), last: history.at(-1) };
      })()`);
      log.push(`${theme}-send=${JSON.stringify(sent)}`);
      await shot(`${theme}-panel-sent`);
      await js(`document.querySelector('[data-orbit]').style.visibility = 'hidden'`);
      await shot(`${theme}-panel-sent-clean`);
      await js(`document.querySelector('[data-orbit]').style.visibility = ''`);
      // 返事を片付けた（字幕が消えた）：used の惑星を星へ戻す
      await js(`window.albireo.invoke('attach:release', undefined)`);
      await sleep(ABSORB_WAIT);
      log.push(`${theme}-after-release=${JSON.stringify(await js(`(async () => ({ list: await window.albireo.invoke('attach:list', undefined), planets: document.querySelectorAll('[data-orbit] .planet').length }))()`))}`);
      // 次の回のために閉じる（添付は残っていない）
      await sleep(AFTER_CLOSE);
      setMainMode('orb');
      await sleep(SETTLE);
      // ダークの回の送信で出た知らせ（キーが無い等）を消してから、ライトの回を撮る
      if (theme === 'dark') {
        win.webContents.reload();
        await new Promise<void>((r) => win.webContents.once('did-finish-load', () => r()));
        await sleep(LOAD);
        await js(`window.albireo.on('content:sent', (p) => { (window.__sent ??= []).push(p); }); window.__albireoMain.attachPreview('img1', ${JSON.stringify(salesUrl)});`);
      }
    }
    // 使ったあと（惑星が星へ戻る途中と、消えたあと）
    await js(`window.__albireoMain.theme('dark'); document.body.style.background = 'radial-gradient(90% 80% at 70% 20%, var(--c-desk-1), var(--c-desk-2))'`);
    setMainMode('orb');
    await sleep(SETTLE);
    await js(`window.__albireoMain.attach({ pending: [], used: [{ id: 'u1', kind: 'image', name: 'sales.png' }, { id: 'u2', kind: 'file', name: 'notes.md' }, { id: 'u3', kind: 'text', name: '選択したテキスト' }] })`);
    await sleep(SETTLE);
    await shot('dark-orb-used');
    await js(`window.__albireoMain.attach({ pending: [], used: [] })`);
    await sleep(ABSORB_WAIT);
    log.push(`orb-hidden-after-used=${await js<boolean>('!!document.querySelector("[data-orbit]").hidden')}`);
    await shot('dark-orb-after');
    log.push(`errors=${JSON.stringify(errors)}`);
  } catch (e) {
    log.push(`error=${(e as Error).stack}`);
  }
  writeFileSync(join(dir, `shots-${tag}.txt`), log.join('\n') + '\n');
  app.quit();
}
