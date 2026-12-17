// e2e: オンボーディングを画面だけで通す。Pleiad Agent · Fireworks のキーを入れてつなぐ。
// Fireworks のキーが 412（アカウント停止）なら行に「停止中」と出て［次へ］が押せないことを確かめ、
// ［編集］で接続先を OpenRouter に替えてつなぎ直し、先へ進んで完了まで行けることを確かめる（IPC で飛ばさない）。
//   op run --env-file=<ALBIREO_E2E_KEY と ALBIREO_E2E_OR_KEY の op 参照だけのファイル> -- node tests/e2e/flow-onboard.mjs <exe のパス>
// 鍵の値は画面の入力欄へ入れるだけで、表示・記録しない。
import { join } from 'node:path';
import { Flow, launch, pageOf, invoke, sleep, cleanDir, writeJson, obConnect, ROOT } from './lib.mjs';

const exe = process.argv[2];
const key = process.env.ALBIREO_E2E_KEY;
const orKey = process.env.ALBIREO_E2E_OR_KEY;
const shotDir = join(ROOT, 'docs', 'shots', 'G');
const userData = join(ROOT, 'temporary', 'e2e-onboard-user');
const f = new Flow('onboard', 'オンボーディングを画面から通す（Pleiad Agent · Fireworks、止まっていれば OpenRouter に替える）', shotDir);
if (!key) { console.error('ALBIREO_E2E_KEY が要る'); process.exit(2); }

cleanDir(userData);
let app;
try {
  app = await launch({ exe, userData });
  let ob, main, r = 'none';
  await f.step('起動してあいさつの画面が出る', async () => { ob = await pageOf(app, 'onboarding'); await sleep(2500); await f.shot(ob, 'onb-01-hello'); });
  await f.step('「はじめる」でエージェントの手順へ。7 つが並び、1 つだけ選ばれている', async () => {
    await ob.click('#go');
    await ob.waitForSelector('#obp .st-choice', { state: 'visible', timeout: 10_000 });
    await sleep(800);
    await f.shot(ob, 'onb-02-agent');
    const n = await ob.evaluate(() => document.querySelectorAll('#obp .st-choice').length);
    const on = await ob.evaluate(() => document.querySelectorAll('#obp .st-choice[aria-checked="true"]').length);
    if (n !== 7 || on !== 1) throw new Error(`選択肢 ${n} 個・選ばれている ${on} 個`);
    return '7 つ・選ばれているのは 1 つ';
  });
  await f.step('Pleiad Agent · Fireworks のキーを入れて［確かめてつなぐ］', async () => {
    r = await obConnect(ob, { conn: 'fw', key });
    await sleep(800);
    await f.shot(ob, 'onb-03-connected');
    const nextOff = await ob.evaluate(() => document.querySelector('#next')?.getAttribute('aria-disabled') === 'true');
    const list = await invoke(ob, 'secrets:list');
    if (r === 'ok' && nextOff) throw new Error('つながったのに次へが押せない');
    if (r === 'stopped' && !nextOff) throw new Error('停止中なのに次へが押せる');
    if (r !== 'ok' && r !== 'stopped') throw new Error(`結果: ${r}`);
    return `結果=${r}／次へ=${nextOff ? '押せない' : '押せる'}／保存された名前=${list.map((x) => x.name).join(', ')}`;
  });
  if (r === 'stopped') {
    await f.step('［編集］で接続先を OpenRouter に替えてつなぎ直す', async () => {
      if (!orKey) throw new Error('ALBIREO_E2E_OR_KEY が無い');
      const r2 = await obConnect(ob, { conn: 'or', key: orKey, edit: true });
      await sleep(1000);
      await f.shot(ob, 'onb-04-openrouter');
      if (r2 !== 'ok') throw new Error(`結果: ${r2}`);
      return 'つながった';
    });
  }
  await f.step('次へ → 名前・声・見た目', async () => {
    await ob.click('#next');
    await ob.waitForSelector('#name', { state: 'visible', timeout: 10_000 });
    await ob.fill('#name', 'アルビレオ');
    await sleep(600);
    await f.shot(ob, 'onb-06-char');
  });
  await f.step('次へ → 信頼の説明 → 同意して終える', async () => {
    await ob.click('#next');
    await ob.waitForSelector('#agree', { state: 'visible', timeout: 10_000 });
    await sleep(500);
    await f.shot(ob, 'onb-07-trust');
    await ob.click('#agree');
  });
  await f.step('窓が閉じ、設定に onboarded と、分けない 1 つの並びが入る', async () => {
    const t = Date.now();
    while (Date.now() - t < 20_000) {
      const open = app.windows().some((p) => p.url().includes('onboarding.html') && !p.isClosed());
      if (!open) break;
      await sleep(300);
    }
    main = await pageOf(app, 'main');
    const s = await invoke(main, 'settings:get');
    if (!s.onboarded) throw new Error('settings.onboarded が false');
    if (s.routing?.split) throw new Error('routing.split が true');
    const first = s.agents.find((a) => a.id === s.routing?.list?.[0]);
    if (!first) throw new Error('並びの先頭が無い');
    await main.waitForSelector('[data-orb]', { state: 'attached', timeout: 15_000 });
    await f.shot(main, 'onb-08-main');
    return `name=${s.character?.name}／先頭: ${first.label}（${first.kind}）`;
  });
} catch (e) {
  f.steps.push({ name: '想定外の中断', ok: false, ms: 0, detail: String(e?.message ?? e).slice(0, 300) });
  console.log('NG 中断', e?.message);
} finally {
  try { await app?.close(); } catch { /* 閉じられない場合は呼び元で掃除 */ }
}
writeJson(join(ROOT, 'docs', 'verify', 'results', 'onboard.json'), f.toJSON());
console.log(f.ok ? 'PASS onboard' : 'FAIL onboard');
process.exit(f.ok ? 0 : 1);
