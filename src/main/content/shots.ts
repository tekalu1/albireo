// 画面写し（ALBIREO_E_SHOTS=<フォルダー> で起動したときだけ）。持ち主：単位 E。
// モックの机（1280×800）と同じ大きさの撮影用の窓に、道具（content_open・content_close）から窓を出して撮る。
// 人の手の動き（ピン・書き込み・最大化・送る）は画面の側の台本（content:shot）でする。人の前面の窓は触らない（焦点を取らない窓）。
// 1 つの組は 1 回の読み込みで続けて撮る（途中の動きは hold=旗 で止めて撮り、go=旗 で放す）。
import { app, BrowserWindow } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sendTo } from '../ipc/handle';
import { loadPage, secureWebPreferences } from '../windows/pages';
import { closeContent, listContent, openContent, resetContent, setAnnotationSink, waitShotReady } from './index';
import { overlay, setShotWindow } from './overlay';
import { loadSettings } from '../store/settings';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Step =
  | { open: Parameters<typeof openContent>[0] }
  | { close: true } // 待たずに閉じ始める（終わりは closed で待つ）
  | { closed: true }
  | { act: string }
  | { shot: string };

const GROUPS: Record<string, Step[]> = {
  explain: [
    { act: 'hold=aim2' }, { open: { demo: 'sales' } }, { act: '' }, { shot: 'explain-mid' },
    { act: 'settle' }, { shot: 'explain' },
  ],
  table: [{ open: { demo: 'quotes' } }, { act: 'settle' }, { shot: 'table' }],
  annotate: [
    { open: { demo: 'lp' } }, { act: 'settle' }, { act: 'annotate' }, { shot: 'annotate' },
    // 目で書き込みを隠す → 戻す。⋮ を開く → ソースを見る → 表示に戻す
    { act: 'eye' }, { shot: 'annotate-off' }, { act: 'eye' },
    { act: 'more' }, { shot: 'annotate-menu' }, { act: 'src' }, { shot: 'annotate-src' }, { act: 'more' }, { act: 'src' },
    { act: 'max' }, { shot: 'max' }, { act: 'max' },
    // 送る → Albireo が見出しとボタンを直す途中（金の枠と、カーソルの名札）で止めて撮る
    { act: 'hold=fix,send' }, { act: '' }, { shot: 'fixed' }, { act: 'go=fix' }, { act: 'settle' }, { shot: 'sent' },
  ],
  // 長いファイル名：見出しの幅を使い切ってから真ん中を省く（拡張子は残す）。ホバーで全部の名前
  name: [
    { open: { demo: 'lp', title: 'lp-draft-2026-winter-campaign-hero-v3.png' } }, { act: 'settle' }, { shot: 'annotate-name' },
    { act: 'tipname' }, { shot: 'annotate-name-tip' }, { act: 'tipoff' },
    { act: 'more' }, { act: 'src' }, { shot: 'annotate-name-src' }, { act: 'more' }, { act: 'src' },
  ],
  many: [
    { open: { demo: 'sales' } }, { act: 'settle' }, { act: 'pin' },
    { open: { demo: 'quotes', alongside: true } }, { act: 'settle' },
    { open: { demo: 'notes', alongside: true } }, { act: 'settle' }, { shot: 'many' },
    { act: 'hold=closing' }, { close: true }, { act: '' }, { shot: 'closing' },
    { act: 'hold=kept,go=closing' }, { shot: 'closing-kept' },
    { closed: true }, { act: 'settle' }, { shot: 'closed' },
  ],
};

/**
 * 本物の重ね窓で、書き込みの窓の目・Esc・設定の反映を確かめる。
 * 入力は webContents.sendInputEvent（その窓の画面にだけ届く。OS のマウス・キーは使わない）。
 * 結果は「ok 〜」「ng 〜」で log に残す（ng があれば content-live.mjs が落とす）。
 */
async function liveAnnotate(log: string[], snap: (name: string) => Promise<void>): Promise<void> {
  log.push(`open → ${await openContent({ demo: 'lp', alongside: true })}`);
  const id = listContent().at(-1)?.id ?? '';
  await snap('3-lp');
  const w = overlay();
  if (!w) { log.push('ng 重ね窓がありません'); return; }
  const wc = w.webContents;
  const js = <T>(code: string): Promise<T> => wc.executeJavaScript(code) as Promise<T>;
  const root = `document.querySelector('.cw[data-id="${id}"]')`;
  const box = (sel: string) => js<{ x: number; y: number; w: number; h: number } | null>(
    `(() => { const e = ${root}?.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  const mouse = async (x: number, y: number, kind: 'mouseDown' | 'mouseUp' | 'mouseMove', down = false) => {
    wc.sendInputEvent({ type: kind, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, modifiers: down ? ['leftbuttondown'] : [] });
    await sleep(30);
  };
  const click = async (sel: string) => {
    const b = await box(sel);
    if (!b) throw new Error(`${sel} がありません`);
    const x = b.x + b.w / 2, y = b.y + b.h / 2;
    await mouse(x, y, 'mouseMove'); await mouse(x, y, 'mouseDown'); await mouse(x, y, 'mouseUp');
    await sleep(400);
  };
  const check = (ok: boolean, what: string) => log.push(`${ok ? 'ok' : 'ng'} ${what}`);

  // 目：印が無いうちは押せない（モックと同じ）。四角を 1 つ書いてから押す
  check(await js<boolean>(`${root}.querySelector('.eye').getAttribute('aria-disabled') === 'true'`), '目は印が無いうちは aria-disabled');
  // 出てくる動き（星から広がる・ほかの窓が場所を空ける）が終わるまで待つ：道具のボタンが本来の大きさで、続けて 2 回同じ場所
  let last = '';
  for (let i = 0; i < 60; i++) {
    const b = await box('.tools-seg [data-v="rect"]');
    const now = b ? `${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.w)}` : '';
    if (b && b.w >= 20 && now === last) break;
    last = now;
    await sleep(250);
  }
  await click('.tools-seg [data-v="rect"]');
  const c = await box('.canvas');
  if (!c) throw new Error('.canvas がありません');
  const x0 = c.x + c.w * 0.3, y0 = c.y + c.h * 0.3, x1 = c.x + c.w * 0.55, y1 = c.y + c.h * 0.5;
  await mouse(x0, y0, 'mouseMove'); await mouse(x0, y0, 'mouseDown');
  for (let i = 1; i <= 6; i++) await mouse(x0 + (x1 - x0) * i / 6, y0 + (y1 - y0) * i / 6, 'mouseMove', true);
  await mouse(x1, y1, 'mouseUp'); await sleep(400);
  const marks = await js<number>(`${root}.querySelectorAll('.ov [data-mk] > *').length`);
  check(marks > 0, `四角を書けた（印 ${marks}）`);
  check(await js<boolean>(`${root}.querySelector('.eye').getAttribute('aria-disabled') === 'false'`), '印を書くと目が押せる');
  await click('.eye');
  check(await js<boolean>(`${root}.querySelector('.ov').classList.contains('is-off')`), '目を押すと書き込みが隠れる');
  await snap('4-eye-off');
  await click('.eye');
  check(await js<boolean>(`!${root}.querySelector('.ov').classList.contains('is-off')`), 'もう一度押すと戻る');

  // ソースを見る：描画の道具は隠れて押せない。表示に戻すと元どおり
  const tools = () => js<{ w: number; inert: boolean }>(`(() => { const s = ${root}.querySelector('.tools-seg'); return { w: s.getBoundingClientRect().width, inert: s.inert && ${root}.querySelector('.grp').inert }; })()`);
  await click('[data-act="more"]'); await click('.cw-menu [data-m="src"]');
  const inSrc = await tools();
  check(inSrc.w === 0 && inSrc.inert, `ソースの表示中は道具が隠れて押せない（幅 ${inSrc.w}・inert ${inSrc.inert}）`);
  await snap('4b-src');
  await click('[data-act="more"]'); await click('.cw-menu [data-m="src"]');
  const back = await tools();
  check(back.w > 0 && !back.inert, `表示に戻すと道具も戻る（幅 ${Math.round(back.w)}・inert ${back.inert}）`);

  // 設定の反映：settings:changed を送ると、明暗・言葉がその場で変わる（設定の保存はしない）
  const before = await js<{ th: string; lang: string }>(`({ th: document.documentElement.dataset.theme, lang: window.Albireo.i18n.lang })`);
  const flip = { theme: before.th === 'light' ? 'dark' : 'light', lang: before.lang === 'ja' ? 'en' : 'ja' };
  wc.send('settings:changed', { ...loadSettings(), ...flip });
  await sleep(600);
  const after = await js<{ th: string; lang: string; send: string }>(`({ th: document.documentElement.dataset.theme, lang: window.Albireo.i18n.lang, send: ${root}.querySelector('[data-act="send"]').getAttribute('aria-label') ?? '' })`);
  check(after.th === flip.theme && after.lang === flip.lang, `設定の変更がその場で効く（${before.th}/${before.lang} → ${after.th}/${after.lang}・送るボタン「${after.send}」）`);
  await snap('5-settings');
  wc.send('settings:changed', { ...loadSettings(), theme: before.th, lang: before.lang });
  await sleep(400);

  // Esc：選んでいる印があれば、まず選択を外す。次の Esc で、いちばん上の固定していない窓（この窓）を閉じる
  await click('.tools-seg [data-v="select"]');
  await mouse((x0 + x1) / 2, y0, 'mouseMove'); await mouse((x0 + x1) / 2, y0, 'mouseDown'); await mouse((x0 + x1) / 2, y0, 'mouseUp');
  await sleep(300);
  const selBefore = await js<number>(`${root}.querySelectorAll('.ov [data-sel] > *').length`);
  const esc = async () => {
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await sleep(500);
  };
  await esc();
  const selAfter = await js<number>(`${root}.querySelectorAll('.ov [data-sel] > *').length`);
  const still = listContent().some((x) => x.id === id);
  check(selBefore > 0 && selAfter === 0 && still, `Esc は先に選択を外す（選択 ${selBefore} → ${selAfter}・窓は残る ${still}）`);
  await esc();
  await sleep(2000);
  check(!listContent().some((x) => x.id === id), `次の Esc でいちばん上の固定していない窓を閉じる（残り ${JSON.stringify(listContent().map((x) => x.id))}）`);
}

/** 本物の重ね窓（透明・焦点を取らない）で、出す・並べる・閉じるを通して撮る（ALBIREO_E_LIVE=<フォルダー>） */
export async function runLive(dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  const log: string[] = [];
  const flush = () => writeFileSync(join(dir, 'live.txt'), log.join('\n') + '\n');
  app.on('web-contents-created', (_e, wc) => wc.on('console-message', (ev) => {
    if (ev.level === 'error' || ev.level === 'warning') { log.push(`console(${wc.getURL().split('?')[0]?.split('/').pop()}): ${ev.message}`); flush(); }
  }));
  const snap = async (name: string) => {
    flush();
    await sleep(2500);
    const w = overlay();
    if (!w) { log.push(`${name}: 重ね窓がありません`); return; }
    if (!w.isVisible()) { log.push(`${name}: visible=false（窓が無いので隠した）`); return; } // 隠れた窓の capturePage は返らない
    writeFileSync(join(dir, `live-${name}.png`), (await w.webContents.capturePage()).toPNG());
    log.push(`${name}: visible=${w.isVisible()} focusable=${w.isFocusable()} bounds=${JSON.stringify(w.getBounds())}`);
  };
  try {
    await sleep(3000);
    log.push(`open → ${await openContent({ demo: 'sales' })}`); await snap('1-open');
    log.push(`open → ${await openContent({ demo: 'notes', alongside: true })}`); await snap('2-two');
    log.push(`list → ${JSON.stringify(listContent().map((w) => w.id))}`);
    await liveAnnotate(log, snap);
    log.push(`close → ${await closeContent()}`); await snap('6-closed');
  } catch (e) {
    log.push(`error=${(e as Error).stack}`);
  } finally {
    writeFileSync(join(dir, 'live.txt'), log.join('\n') + '\n');
    app.exit(0);
  }
}

export async function runShots(dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  const log: string[] = [];
  let theme: 'dark' | 'light' = 'dark';
  setAnnotationSink(async (text, png) => {
    writeFileSync(join(dir, `annotation-${theme}.txt`), text + '\n');
    writeFileSync(join(dir, `annotation-${theme}.png`), png);
    log.push(`[${theme}] sendAnnotation: ${text.split('\n').length} 行・png ${png.length} バイト`);
  });
  const win = new BrowserWindow({
    width: 1280, height: 800, useContentSize: true, x: 0, y: 0,
    frame: false, resizable: false, focusable: false, skipTaskbar: true, show: false,
    webPreferences: { ...secureWebPreferences(), backgroundThrottling: false },
  });
  try {
    win.showInactive();
    for (theme of ['dark', 'light'] as const) {
      const only = (process.env.ALBIREO_E_ONLY || '').split(',').filter(Boolean);
      for (const [group, steps] of Object.entries(GROUPS)) {
        if (only.length && !only.includes(group)) continue;
        resetContent();
        setShotWindow(win);
        await loadPage(win, 'content', { shot: '1', theme, lang: 'ja' });
        let closing: Promise<string> | null = null;
        // hold=旗 は、次の操作（open・close）を送ってから待つ
        let pending: { key: string; ready: Promise<boolean>; act: string } | null = null;
        const send = (act: string) => {
          const key = `${group}:${act}:${Math.random().toString(36).slice(2, 7)}`;
          const ready = waitShotReady(key);
          sendTo(win, 'content:shot', { name: key, theme, lang: 'ja' });
          return { key, ready, act };
        };
        const settle = async () => {
          if (!pending) return;
          if (!(await pending.ready)) log.push(`[${theme}/${group}] ${pending.act}: 合図が来ませんでした`);
          pending = null;
        };
        for (const s of steps) {
          if ('open' in s) log.push(`[${theme}/${group}] content_open → ${await openContent(s.open)}`);
          else if ('close' in s) closing = closeContent();
          else if ('closed' in s) { await settle(); log.push(`[${theme}/${group}] content_close → ${await closing}`); closing = null; }
          else if ('act' in s) {
            if (!s.act) { await settle(); continue; }
            await settle();
            pending = send(s.act);
            if (!s.act.startsWith('hold=')) await settle();
          } else if ('shot' in s) {
            await settle();
            await sleep(300);
            writeFileSync(join(dir, `${s.shot}-${theme}.png`), (await win.webContents.capturePage()).toPNG());
            if (process.env.ALBIREO_E_PROBE) log.push(`probe ${s.shot}: ${await win.webContents.executeJavaScript(process.env.ALBIREO_E_PROBE)}`);
          }
        }
        await settle();
        if (closing) await closing;
      }
    }
  } catch (e) {
    log.push(`error=${(e as Error).stack}`);
  } finally {
    writeFileSync(join(dir, 'shots.txt'), log.join('\n') + '\n');
    setShotWindow(null);
    app.exit(0);
  }
}
