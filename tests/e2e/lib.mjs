// e2e の共通部品（持ち主：単位 G）。
// Playwright の _electron で本体（開発の `.` か、入れた Albireo.exe）を起動し、窓を CDP で見て・撮って・押す。
// OS のキー入力・マウスは使わない。窓は hook.cjs で見えない・フォーカスを取らない形にする（人の前面の窓に触らない）。
import { _electron as electron } from 'playwright-core';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HOOK = join(ROOT, 'tests', 'e2e', 'hook.cjs');

/** 結果の記録。flow ごとに steps を積み、最後に JSON と画面写しを docs/verify に出す */
export class Flow {
  constructor(id, title, shotDir) {
    this.id = id;
    this.title = title;
    this.shotDir = shotDir;
    this.steps = [];
    this.shots = [];
    this.notes = [];
    this.t0 = Date.now();
    mkdirSync(shotDir, { recursive: true });
  }
  /** 1 つの確かめ。fn が投げる・false を返すと失敗として記録して続ける */
  async step(name, fn) {
    const t = Date.now();
    try {
      const r = await fn();
      const ok = r !== false;
      this.steps.push({ name, ok, ms: Date.now() - t, detail: typeof r === 'string' ? r : undefined });
      console.log(`${ok ? 'OK' : 'NG'}  [${this.id}] ${name}${typeof r === 'string' ? ` — ${r}` : ''}`);
      return ok ? (r ?? true) : false;
    } catch (e) {
      const msg = String(e?.message ?? e).split('\n')[0].slice(0, 300);
      this.steps.push({ name, ok: false, ms: Date.now() - t, detail: msg });
      console.log(`NG  [${this.id}] ${name} — ${msg}`);
      return false;
    }
  }
  /** まだ main に無い機能の流れ：失敗として記録して先へ進む */
  missing(name, why) {
    this.steps.push({ name, ok: false, ms: 0, detail: `未実装: ${why}`, missing: true });
    console.log(`NG  [${this.id}] ${name} — 未実装: ${why}`);
  }
  async shot(page, name) {
    const file = `${this.id}-${name}.png`;
    try {
      // 画面に出る鍵の末尾 4 文字（••••••••abcd）は、写しに残さない
      await page.evaluate(() => {
        const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) if (/•{3,}\S{4}/.test(n.nodeValue)) n.nodeValue = n.nodeValue.replace(/(•{3,})\S{4}/g, '$1••••');
      }).catch(() => {});
      await page.screenshot({ path: join(this.shotDir, file) });
      this.shots.push(file);
    } catch (e) {
      this.notes.push(`画面写し ${file} が撮れない: ${String(e?.message ?? e).split('\n')[0]}`);
    }
  }
  get ok() { return this.steps.every((s) => s.ok); }
  toJSON() { return { id: this.id, title: this.title, ok: this.ok, ms: Date.now() - this.t0, steps: this.steps, shots: this.shots, notes: this.notes }; }
}

/**
 * 本体を起動する。
 * exe 無し：開発のビルド（out/）を `electron .` で。exe あり：入れた Albireo.exe を。
 * userData は渡した別の場所（本物の設定・鍵に触らない）。env の FIREWORKS_API_KEY などは本体にそのまま渡る。
 */
export async function launch({ exe, userData, env = {}, args = [] } = {}) {
  if (!userData) throw new Error('userData が要る');
  mkdirSync(userData, { recursive: true });
  const e = {
    ...process.env,
    ...env,
    NODE_OPTIONS: `--require=${HOOK}${process.env.NODE_OPTIONS ? ` ${process.env.NODE_OPTIONS}` : ''}`,
  };
  // 親のシェルが ELECTRON_RUN_AS_NODE=1 を持っていると、Electron が Node として動き、窓が出ない
  delete e.ELECTRON_RUN_AS_NODE;
  const opts = exe
    ? { executablePath: exe, args: [`--user-data-dir=${userData}`, ...args], env: e, timeout: 60_000 }
    : { args: [ROOT, `--user-data-dir=${userData}`, ...args], env: e, timeout: 60_000 };
  const app = await electron.launch(opts);
  return app;
}

/** 窓の URL（…/main.html?…）の page 名で探す。出るまで待つ */
export async function pageOf(app, name, timeout = 30_000) {
  const t = Date.now();
  while (Date.now() - t < timeout) {
    for (const p of app.windows()) {
      const u = p.url();
      if (u.includes(`/${name}.html`) || u.includes(`\\${name}.html`)) return p;
    }
    await sleep(200);
  }
  throw new Error(`窓 ${name} が ${timeout}ms で出ない（今ある窓: ${app.windows().map((p) => p.url()).join(', ')}）`);
}

/** レンダラーから IPC を呼ぶ（preload の window.albireo.invoke） */
export const invoke = (page, channel, req) => page.evaluate(([c, r]) => window.albireo.invoke(c, r), [channel, req]);

/**
 * オンボーディングを IPC で済ませてメインの窓を返す（text の flow は DOM で通しで確かめているので、他の flow はこれで早く入る）。
 * 鍵は env の ALBIREO_E2E_KEY（op run で渡す。値は出さない）。
 */
export async function bootstrap({ exe, userData, key, env = {}, args = [] }) {
  cleanDir(userData);
  const app = await launch({ exe, userData, env, args });
  const ob = await pageOf(app, 'onboarding');
  await invoke(ob, 'secrets:set', { name: 'FIREWORKS_API_KEY', value: key });
  // OpenRouter の鍵（ALBIREO_E2E_OR_KEY）があれば、Fireworks を先頭のまま 2 つ目の接続先として足す（Fireworks が止まっていても返事が通るかを確かめるため）
  if (process.env.ALBIREO_E2E_OR_KEY) await addFallback(ob, process.env.ALBIREO_E2E_OR_KEY);
  await invoke(ob, 'onboarding:finish').catch(() => { /* 窓が閉じて応答が返らないことがある */ });
  const t = Date.now();
  while (Date.now() - t < 20_000 && app.windows().some((p) => p.url().includes('onboarding.html') && !p.isClosed())) await sleep(200);
  const main = await pageOf(app, 'main');
  await main.waitForSelector('[data-orb]', { state: 'attached', timeout: 15_000 });
  return { app, main };
}

/**
 * はじめての画面で Pleiad Agent を選び、接続先（conn：fw・or…）とキーを入れて［確かめてつなぐ］を押す。
 * 行が出るか、欄に失敗が出るまで待つ。返り値：'ok' | 'stopped' | 'fail' | 'none'。鍵の値は欄へ入れるだけで、表示・記録しない。
 */
export async function obConnect(ob, { conn = 'fw', key, edit = false } = {}) {
  if (edit) { await ob.click('#agents [data-act="edit"]'); await ob.waitForSelector('#obp .st-choice', { state: 'visible', timeout: 10_000 }); }
  await ob.click('#obp .st-choice[data-v="pa"]');
  if (conn !== 'fw') {
    await ob.click('#obp [data-sel="conn"]');
    await ob.waitForSelector('#obMenu:not([hidden]) .st-opt', { timeout: 10_000 });
    const name = { fw: 'Fireworks', or: 'OpenRouter', oa: 'OpenAI', an: 'Anthropic' }[conn] || conn;
    await ob.click(`#obMenu .st-opt:has-text("${name}")`);
  }
  await ob.fill('#ob-key', key);
  await ob.click('#obp [data-act="go"]');
  return ob.waitForFunction(() => {
    const row = document.querySelector('#agents:not([hidden]) .ag');
    if (row && /停止中|stopped/i.test(row.textContent)) return 'stopped';
    if (row && document.querySelector('#addp')?.hidden) return 'ok';
    const e = document.querySelector('#obp .err');
    if (e && !e.hidden && e.textContent.trim()) return 'fail';
    return false;
  }, null, { timeout: 90_000, polling: 500 }).then((h) => h.jsonValue()).catch(() => 'none');
}

/**
 * 2 つ目の接続先として OpenRouter（OpenAI 互換・claude-haiku-4.5）を足す。Fireworks は無効にせず先頭のまま。
 * 鍵の値は渡された変数から本体の保管庫へ入れるだけで、表示・記録しない。返り値は「id:on/off」の並び。
 */
export async function addFallback(page, orKey, model = 'anthropic/claude-haiku-4.5') {
  if (!orKey) throw new Error('ALBIREO_E2E_OR_KEY が無い');
  await invoke(page, 'secrets:set', { name: 'OPENROUTER_API_KEY', value: orKey });
  const s = await invoke(page, 'settings:get');
  const agents = s.agents.map((a) => ({
    id: a.id, kind: a.kind, label: a.label, model: a.model, enabled: a.enabled, level: a.level,
    ...(a.baseUrl ? { baseUrl: a.baseUrl } : {}), ...(a.secretRef ? { secretRef: a.secretRef } : {}),
  }));
  const mine = agents.find((a) => a.id === 'or-verify');
  if (mine) { mine.enabled = true; mine.model = model; }
  else agents.push({ id: 'or-verify', kind: 'openai-compatible', label: 'OpenRouter 検証', model, enabled: true, level: 1, baseUrl: 'https://openrouter.ai/api/v1', secretRef: 'OPENROUTER_API_KEY' });
  await invoke(page, 'agent:save', agents);
  return agents.map((a) => `${a.id}:${a.enabled ? 'on' : 'off'}`);
}

/**
 * 文字で頼んで、end（または error）まで流れを集める。tools は呼ばれた道具の名前。
 * 返り値：{ text, tools, events, error?, timeout?, ms }
 */
export async function ask(main, text, { timeout = 90_000, via = 'text' } = {}) {
  const t0 = Date.now();
  const r = await main.evaluate(([q, tm, v]) => new Promise((resolve) => {
    const events = [], issues = [];
    let off = () => {}, off2 = () => {};
    const done = (x) => { off(); off2(); resolve({ events, issues, ...x }); };
    // Fireworks の口座の状態（402/403/412）の通知。値は種類だけ
    off2 = window.albireo.on('agent:fireworksIssue', (i) => issues.push(i));
    off = window.albireo.on('agent:stream', (e) => {
      events.push(e);
      if (e.type === 'end') done({ text: e.text });
      else if (e.type === 'error') done({ error: e.message });
    });
    window.albireo.invoke('agent:send', { text: q, via: v }).catch((e) => done({ error: String(e) }));
    setTimeout(() => done({ timeout: true }), tm);
  }), [text, timeout, via]);
  r.ms = Date.now() - t0;
  r.tools = r.events.filter((e) => e.type === 'tool' && e.phase === 'start').map((e) => e.name);
  r.text ??= r.events.filter((e) => e.type === 'delta').map((e) => e.text).join('');
  return r;
}

export function cleanDir(dir) {
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}

export function writeJson(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}
