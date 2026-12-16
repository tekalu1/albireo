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
    { act: 'max' }, { shot: 'max' }, { act: 'send' }, { shot: 'sent' },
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
    log.push(`close → ${await closeContent()}`); await snap('3-closed');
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
