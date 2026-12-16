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

export function cleanDir(dir) {
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}

export function writeJson(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}
