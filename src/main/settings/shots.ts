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
  // エージェント（モック agent-settings 06：7 つから 1 つ選ぶ → 状態・キー → モデル → つなぐ）
  { name: 'ob-02-agent', page: 'onboarding', query: { state: 'agent' } },
  { name: 'ob-02b-agent-codex', page: 'onboarding', query: { state: 'agent', ag: 'cx' } },
  { name: 'ob-02c-agent-pa', page: 'onboarding', query: { state: 'agent', ag: 'pa' } },
  { name: 'ob-02d-agent-pa-or', page: 'onboarding', query: { state: 'agent', ag: 'pa', cn: 'or' }, js: BOTTOM('body') },
  { name: 'ob-02e-agent-pa-custom', page: 'onboarding', query: { state: 'agent', ag: 'pa', cn: 'cu' }, js: BOTTOM('body') },
  { name: 'ob-02f-agent-notinstalled', page: 'onboarding', query: { state: 'agent', ag: 'dv' } },
  { name: 'ob-02g-agent-signedout', page: 'onboarding', query: { state: 'agent', ag: 'oc' } },
  { name: 'ob-02h-agent-pending', page: 'onboarding', query: { state: 'agent-pending', ag: 'oc' } },
  { name: 'ob-02i-agent-noclaude', page: 'onboarding', query: { state: 'agent', missing: 'claude-code' } },
  { name: 'ob-02j-agent-menu-conn', page: 'onboarding', query: { state: 'agent', ag: 'pa', menu: 'conn' } },
  { name: 'ob-02k-agent-menu-model', page: 'onboarding', query: { state: 'agent', ag: 'pa', menu: 'model' } },
  { name: 'ob-02l-agent-menu-typed', page: 'onboarding', query: { state: 'agent', ag: 'pa', menu: 'model', q: 'my-tuned-model' } },
  { name: 'ob-02m-agent-menu-nolist', page: 'onboarding', query: { state: 'agent', ag: 'ag', menu: 'model' } },
  { name: 'ob-03-agent-failed-key', page: 'onboarding', query: { state: 'agent-failed', ag: 'pa', fail: 'key' }, js: BOTTOM('body') },
  { name: 'ob-04-agent-failed-model', page: 'onboarding', query: { state: 'agent-failed', ag: 'pa', fail: 'model' }, js: BOTTOM('body') },
  { name: 'ob-05-agent-failed-net', page: 'onboarding', query: { state: 'agent-failed', ag: 'pa', fail: 'net' }, js: BOTTOM('body') },
  { name: 'ob-05b-agent-failed-login', page: 'onboarding', query: { state: 'agent-failed', ag: 'cc', fail: 'login' }, js: BOTTOM('body') },
  { name: 'ob-06-agent-done', page: 'onboarding', query: { state: 'agent-done' } },
  { name: 'ob-07-agent-edit', page: 'onboarding', query: { state: 'agent-edit' } },
  { name: 'ob-20-agent-light', page: 'onboarding', query: { state: 'agent', ag: 'pa' }, js: `document.documentElement.dataset.theme = 'light'` },
  { name: 'ob-21-agent-done-light', page: 'onboarding', query: { state: 'agent-done' }, js: `document.documentElement.dataset.theme = 'light'` },
  { name: 'ob-09-char', page: 'onboarding', query: { state: 'char' } },
  { name: 'ob-10-trust', page: 'onboarding', query: { state: 'trust' } },
  { name: 'ob-11-trust-mac', page: 'onboarding', query: { state: 'trust', os: 'mac' }, js: BOTTOM('body') },
  { name: 'ob-12-done', page: 'onboarding', query: { state: 'done' } },
  { name: 'ob-13-again', page: 'onboarding', query: { state: 'again' } },
  { name: 'ob-14-narrow', page: 'onboarding', query: { state: 'agent' }, width: 720, height: 600 },
  { name: 'ob-17-hello-prefs', page: 'onboarding', query: { state: 'hello' }, wait: 4500, js: PREFS },
  // Fireworks のアカウント停止（412）。キーは保存して「利用停止中」の行で残し、［編集］でほかのエージェントを選ぶ
  { name: 'ob-18-agent-stopped', page: 'onboarding', query: { state: 'agent-stopped', fail: 'billing' } },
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
  // エージェントの画面（モック agent-settings の 01〜05）
  set('04-agents', 'agents'),
  set('04b-agents-one', 'agents-one'),
  set('04c-agents-edit', 'agents-edit'),
  set('04d-agents-model', 'agents-model'),
  set('04e-agents-pa', 'agents-pa'),
  set('04f-agents-add', 'agents-add'),
  set('04g-agents-login', 'agents-login'),
  set('04h-agents-agent-menu', 'agents-agent'),
  set('04i-agents-split', 'agents-split'),
  set('04j-agents-noclaude', 'agents-noclaude'),
  set('04k-agents-light', 'agents-pa', { js: LIGHT }),
  set('04l-agents-narrow', 'agents-edit', { width: 420 }),
  set('07-perm', 'perm'),
  set('08-perm-mac', 'perm-mac'),
  set('09-secret', 'secret'),
  set('10-secret-add', 'secret-add'),
  set('11-char', 'char'),
  set('18-char-look', 'char-look', { js: VIEW_BOTTOM('char') }),
  // ライト（モックの s-char-light）と、いちばん狭い窓（windows.ts の minWidth 420）
  set('19-char-light', 'char', { js: LIGHT }),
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
  // モックと同じ表示領域で比較する。通常の画面写しとは別に fast- を指定して撮る。
  const fast: Shot[] = [
    'agent-fast', 'agent-fastcpu', 'agent-fastdl', 'agent-fastmem', 'agent-fastok', 'agent-faston',
    'agent-fastor', 'agent-fastorbad', 'agent-fastorok', 'agent-fastpa', 'agent-fastspace', 'agent-faststop',
    'trust-fastdl', 'agents', 'agents-fcpu', 'agents-fcpuok', 'agents-fdl', 'agents-fmem', 'agents-fok',
    'agents-fon', 'agents-for', 'agents-forbad', 'agents-forok', 'agents-forshared', 'agents-forstop',
    'agents-fpa', 'agents-fspace', 'agents-fsplit', 'agents-fstop', 'agents-fverify',
    'root-fdlstop', 'root-forstop', 'root-fsplit',
  ].map(state => ({
    name: 'fast-' + state, query: { state, fixed: '1' },
    ...(/^(agent-|trust-)/.test(state) ? { page: 'onboarding' as const } : { page: 'settings' as const, width: 480, height: 900 }),
  }));
  const list = (only?.startsWith('fast') ? fast : [...ONBOARDING, ...SETTINGS_SHOTS]).filter(s => !only || s.name.startsWith(only));
  const log: string[] = [];
  for (const s of list) {
    const win = new BrowserWindow({
      width: s.width ?? (s.page === 'onboarding' ? 960 : 560),
      height: s.height ?? (s.page === 'onboarding' ? 640 : 720),
      frame: !s.query.fixed,
      useContentSize: !!s.query.fixed || s.page === 'onboarding',   // 実物の窓と同じ（中身が 960×640）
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
