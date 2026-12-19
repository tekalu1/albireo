// 出した版の Albireo を起動して、IPC（preload の window.albireo）で頼み・止め・記録の読み出しをする。
// tests/e2e/lib.mjs から、ベンチマークに要る分だけを写した（ベンチマークは出した版のソースや配布物と組み合わせて走らせるので、自分だけで閉じる）。
import { _electron as electron } from 'playwright-core';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'hook.cjs');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function cleanDir(dir) {
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}

/** 本体を起動する。userData は人の設定（%APPDATA%\Albireo）とは別の場所 */
export async function launch({ exe, userData, env = {} }) {
  mkdirSync(userData, { recursive: true });
  const e = { ...process.env, ...env, NODE_OPTIONS: `--require=${HOOK}` };
  return electron.launch({ executablePath: exe, args: [`--user-data-dir=${userData}`], env: e, timeout: 90_000 });
}

/** 窓の URL（…/main.html?…）の名前で探す。出るまで待つ */
export async function pageOf(app, name, timeout = 30_000) {
  const t = Date.now();
  while (Date.now() - t < timeout) {
    for (const p of app.windows()) {
      const u = p.url();
      if (!p.isClosed() && (u.includes(`/${name}.html`) || u.includes(`\\${name}.html`))) return p;
    }
    await sleep(200);
  }
  throw new Error(`window ${name} did not appear in ${timeout}ms`);
}

export const invoke = (page, channel, req) => page.evaluate(([c, r]) => window.albireo.invoke(c, r), [channel, req]);

/**
 * 型になる userData を作る：はじめての画面を IPC で済ませ、鍵（Fireworks）を本体の保管庫に入れ、
 * model が 'claude-code' なら Claude Code を先頭の接続先にする。鍵の値は env から本体へ渡すだけで、表示・記録しない。
 */
export async function makeTemplate({ exe, userData, model }) {
  cleanDir(userData);
  const app = await launch({ exe, userData });
  try {
    const ob = await pageOf(app, 'onboarding', 60_000);
    const key = process.env.FIREWORKS_API_KEY;
    if (model === 'fireworks') {
      if (!key) throw new Error('FIREWORKS_API_KEY is not set (run through bench/op.sh)');
      await invoke(ob, 'secrets:set', { name: 'FIREWORKS_API_KEY', value: key });
    }
    if (model === 'claude-code') {
      const s = await invoke(ob, 'settings:get');
      const agents = [
        { id: 'bench-claude-code', kind: 'claude-code', label: 'Claude Code', model: '', enabled: true, level: 1 },
        ...s.agents.map((a) => ({ ...strip(a), enabled: false })),
      ];
      await invoke(ob, 'agent:save', agents);
    }
    await invoke(ob, 'onboarding:finish').catch(() => { /* 窓が閉じて応答が返らないことがある */ });
    const main = await pageOf(app, 'main', 30_000);
    await main.waitForSelector('[data-orb]', { state: 'attached', timeout: 30_000 });
    const list = await invoke(main, 'agent:list');
    return list.filter((a) => a.enabled).map((a) => a.kind + (a.model ? `:${a.model.split('/').pop()}` : ''));
  } finally {
    await app.close().catch(() => {});
  }
}

const strip = (a) => ({
  id: a.id, kind: a.kind, label: a.label, model: a.model, enabled: a.enabled, level: a.level,
  ...(a.baseUrl ? { baseUrl: a.baseUrl } : {}), ...(a.secretRef ? { secretRef: a.secretRef } : {}), ...(a.name ? { name: a.name } : {}),
});

/** 型の userData を写して起動し、頼みの窓（main）を返す */
export async function start({ exe, template, userData }) {
  cleanDir(userData);
  cpSync(template, userData, { recursive: true });
  const app = await launch({ exe, userData });
  const main = await pageOf(app, 'main', 60_000);
  await main.waitForSelector('[data-orb]', { state: 'attached', timeout: 30_000 });
  // 流れ（agent:stream）を、頼みをまたいで窓の中に貯める。Node の側は drain で読む
  await main.evaluate(() => {
    window.__bench = { events: [] };
    window.albireo.on('agent:stream', (e) => window.__bench.events.push({ ...e, t: Date.now() }));
  });
  return { app, main };
}

/** 貯めた流れを取り出す（取り出した分は消える） */
export const drain = (main) => main.evaluate(() => window.__bench.events.splice(0));

/** 頼みを送る（返事は待たない）。via は 'text' か 'voice' */
export const send = (main, text, via = 'text') => invoke(main, 'agent:send', { text, via });
export const stop = (main) => invoke(main, 'agent:stop');
export const history = (main) => invoke(main, 'agent:history');

/**
 * 流れを集めながら、pred が真を返すか timeout まで待つ。返り値は集めた流れ全部
 * pred(events) は、その時点までの流れで判断する
 */
export async function collect(main, pred, timeout) {
  const events = [];
  const t0 = Date.now();
  for (;;) {
    events.push(...await drain(main));
    if (pred(events)) return { events, timeout: false };
    if (Date.now() - t0 > timeout) return { events, timeout: true };
    await sleep(250);
  }
}

export const ended = (events) => events.some((e) => e.type === 'end' || e.type === 'error');
