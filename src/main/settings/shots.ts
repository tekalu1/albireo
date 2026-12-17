// 画面写し（単位 F）：ALBIREO_SHOT_DIR を付けて起動すると、オンボーディングと設定の各状態を
// 見えない窓で開き、capturePage で撮って終わる。人の前面の窓には触らない（tests/shots/f-shots.mjs から呼ぶ）。
import { app, BrowserWindow } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPage, secureWebPreferences } from '../windows/pages';

/** js：撮る前にページで走らせる（下まで送るなど。人の入力は使わない） */
type Shot = { name: string; page: 'onboarding' | 'settings'; query: Record<string, string>; wait?: number; width?: number; height?: number; js?: string };
const PREFS = `(async () => {
  document.querySelector('.pt-th').click();
  document.querySelector('.pt-lg [data-v="en"]').click();
  localStorage.removeItem('albireo.theme'); localStorage.removeItem('albireo.lang');
  await new Promise((r) => setTimeout(r, 900));
})()`;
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
  { name: 'ob-15-agent-more-opencode', page: 'onboarding', query: { state: 'agent-more', p: 'oc' } },
  { name: 'ob-16-agent-more-saved', page: 'onboarding', query: { state: 'agent-more', p: 'oc', with: 'or' }, js: BOTTOM('body') },
  { name: 'ob-17-hello-prefs', page: 'onboarding', query: { state: 'hello' }, wait: 4500, js: PREFS },
  // 所見 1：Fireworks のアカウント停止（412）。キーは保存して「停止中」で残し、ほかの組を足して先へ進む
  { name: 'ob-18-agent-stopped', page: 'onboarding', query: { state: 'agent-stopped', fail: 'billing' } },
  { name: 'ob-19-agent-stopped-added', page: 'onboarding', query: { state: 'agent-stopped', fail: 'billing', with: 'or' }, js: BOTTOM('body') },
];

/** 設定の画面の状態。窓は板 432 ＋影の余白 24×2（windows.ts の sheetBounds と同じ） */
const VIEW_BOTTOM = (v: string) => `(() => { const e = document.querySelector('.st-view[data-view="${v}"]'); if (e) e.scrollTop = e.scrollHeight; })()`;
const set = (name: string, state: string, extra: Partial<Shot> = {}): Shot => ({ name: `set-${name}`, page: 'settings', query: { state }, width: 480, height: 720, ...extra });
const LIGHT = `document.documentElement.dataset.theme = 'light'`;
// 本物の IPC で開き（分けた userData・キー無し）、名前を変えて保存まで届くかを確かめる（届かなければ NG）
const SAVE_NAME = `(async () => {
  const w = (ms) => new Promise((r) => setTimeout(r, ms));
  document.querySelector('[data-go="char"]').click(); await w(900);
  const i = document.querySelector('[data-name]'); i.value = 'Vega'; i.dispatchEvent(new Event('input', { bubbles: true })); await w(1200);
  const s = await window.albireo.invoke('settings:get');
  if (s.character.name !== 'Vega') throw new Error('name not saved: ' + s.character.name);
  i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); await w(1200);
})()`;
export const SETTINGS_SHOTS: Shot[] = [
  { name: 'set-00-real', page: 'settings', query: {}, width: 480, height: 720 },
  { name: 'set-00-real-save', page: 'settings', query: {}, width: 480, height: 720, js: SAVE_NAME },
  set('01-root', 'root'),
  set('02-call', 'call'),
  set('03-call-nogpu', 'call-nogpu'),
  set('04-conn', 'conn'),
  set('05-conn-unset', 'conn-unset'),
  set('06-conn-failed', 'conn-failed'),
  set('07-perm', 'perm'),
  set('08-perm-mac', 'perm-mac'),
  set('09-secret', 'secret'),
  set('10-secret-add', 'secret-add'),
  set('11-char', 'char'),
  set('12-char-tier', 'char-tier'),
  set('13-char-add', 'char-add'),
  set('22-char-add-saved', 'char-addsaved', { js: `document.querySelector('form[data-aform]')?.scrollIntoView({ block: 'end' })` }),
  set('14-char-drag', 'char-drag'),
  set('15-char-skip', 'char-skip'),
  set('16-char-failed', 'char-failed'),
  set('17-char-pc', 'char-pc'),
  set('18-char-look', 'char-look', { js: VIEW_BOTTOM('char') }),
  // ライト（モックの s-char-light）と、いちばん狭い窓（windows.ts の minWidth 420）
  set('19-char-light', 'char', { js: LIGHT }),
  set('20-char-narrow', 'char', { width: 420 }),
  set('21-char-narrow-light', 'char', { width: 420, js: LIGHT }),
  set('23-root-prefs', 'root', { js: PREFS }),
  // アップデートの行（モック mockups/update の 8 つの状態。?state=root&up=… は settings.js の見本）
  ...['current', 'checking', 'downloading', 'ready', 'waiting', 'restarting', 'after', 'error', 'page'].map((up) =>
    set(`up-${up}`, 'root', { query: { state: 'root', up } })),
  set('up-ready-light', 'root', { query: { state: 'root', up: 'ready' }, js: LIGHT }),
  set('up-downloading-light', 'root', { query: { state: 'root', up: 'downloading' }, js: LIGHT }),
];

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
