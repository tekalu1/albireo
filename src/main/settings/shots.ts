// 画面写し（単位 F）：ALBIREO_SHOT_DIR を付けて起動すると、オンボーディングと設定の各状態を
// 見えない窓で開き、capturePage で撮って終わる。人の前面の窓には触らない（tests/shots/f-shots.mjs から呼ぶ）。
import { app, BrowserWindow } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPage, secureWebPreferences } from '../windows/pages';

/** js：撮る前にページで走らせる（下まで送るなど。人の入力は使わない） */
type Shot = { name: string; page: 'onboarding' | 'settings'; query: Record<string, string>; wait?: number; width?: number; height?: number; js?: string };
const BOTTOM = (id: string) => `(() => { const e = document.getElementById(${JSON.stringify(id)}); if (e) e.scrollTop = e.scrollHeight; })()`;

const ONBOARDING: Shot[] = [
  { name: 'ob-01-hello', page: 'onboarding', query: {}, wait: 4500 },
  { name: 'ob-02-agent', page: 'onboarding', query: { state: 'agent' } },
  { name: 'ob-03-agent-failed-key', page: 'onboarding', query: { state: 'agent-failed', fail: 'key' } },
  { name: 'ob-04-agent-failed-model', page: 'onboarding', query: { state: 'agent-failed', fail: 'model' } },
  { name: 'ob-05-agent-failed-net', page: 'onboarding', query: { state: 'agent-failed', fail: 'net' } },
  { name: 'ob-06-agent-done', page: 'onboarding', query: { state: 'agent-done' } },
  { name: 'ob-07-agent-more', page: 'onboarding', query: { state: 'agent-more' } },
  { name: 'ob-08-agent-routed', page: 'onboarding', query: { state: 'agent-routed' } },
  { name: 'ob-09-char', page: 'onboarding', query: { state: 'char' } },
  { name: 'ob-10-trust', page: 'onboarding', query: { state: 'trust' } },
  { name: 'ob-11-trust-mac', page: 'onboarding', query: { state: 'trust', os: 'mac' }, js: BOTTOM('body') },
  { name: 'ob-12-done', page: 'onboarding', query: { state: 'done' } },
  { name: 'ob-13-again', page: 'onboarding', query: { state: 'again' } },
  { name: 'ob-14-narrow', page: 'onboarding', query: { state: 'agent-routed' }, width: 720, height: 600 },
];

/** 設定の画面の状態（設定の画面を移したら足す） */
export const SETTINGS_SHOTS: Shot[] = [];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runShots(dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  const only = process.env.ALBIREO_SHOT_ONLY;
  const list = [...ONBOARDING, ...SETTINGS_SHOTS].filter((s) => !only || s.name.startsWith(only));
  const log: string[] = [];
  for (const s of list) {
    const win = new BrowserWindow({
      width: s.width ?? (s.page === 'onboarding' ? 960 : 560),
      height: s.height ?? (s.page === 'onboarding' ? 640 : 720),
      show: false,
      focusable: false,
      skipTaskbar: true,
      backgroundColor: '#0b0c0f',
      webPreferences: { ...secureWebPreferences(), backgroundThrottling: false },
    });
    // 隠した窓では rAF がほぼ止まり、キャラの状態の移りが進まない。透明・焦点なしで出して描かせる（人の前面は奪わない）
    win.setOpacity(0);
    win.showInactive();
    const errors: string[] = [];
    // 土台の tokens.css の Web フォントは CSP で止まる（親に伝えた既知のもの）。それ以外の誤りだけ数える
    win.webContents.on('console-message', (e) => { if (e.level === 'error' && !e.message.includes('fonts.googleapis.com')) errors.push(e.message); });
    win.webContents.on('preload-error', (_e, _p, err) => errors.push(String(err)));
    try {
      await loadPage(win, s.page, s.query);
      await sleep(s.wait ?? 2500);
      if (s.js) { await win.webContents.executeJavaScript(s.js); await sleep(400); }
      const img = await win.webContents.capturePage();
      writeFileSync(join(dir, `${s.name}.png`), img.toPNG());
      log.push(`${s.name}: ${img.getSize().width}x${img.getSize().height}${errors.length ? ` errors=${JSON.stringify(errors)}` : ''}`);
    } catch (e) {
      log.push(`${s.name}: NG ${String(e)}`);
    }
    win.destroy();
  }
  writeFileSync(join(dir, 'shots.txt'), log.join('\n') + '\n');
  app.quit();
}
