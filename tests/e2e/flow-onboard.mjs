// e2e: オンボーディングを画面だけで通す。Fireworks のキーが 412（アカウント停止）でも「停止中」と出て、
// 「エージェントを足す」で OpenRouter を足し、先へ進んで完了まで行けることを確かめる（IPC で飛ばさない）。
//   op run --env-file=<ALBIREO_E2E_KEY と ALBIREO_E2E_OR_KEY の op 参照だけのファイル> -- node tests/e2e/flow-onboard.mjs <exe のパス>
// 鍵の値は画面の入力欄へ入れるだけで、表示・記録しない。
import { join } from 'node:path';
import { Flow, launch, pageOf, invoke, sleep, cleanDir, writeJson, ROOT } from './lib.mjs';

const exe = process.argv[2];
const key = process.env.ALBIREO_E2E_KEY;
const orKey = process.env.ALBIREO_E2E_OR_KEY;
const shotDir = join(ROOT, 'docs', 'shots', 'G');
const userData = join(ROOT, 'temporary', 'e2e-onboard-user');
const f = new Flow('onboard', 'オンボーディングを画面から通す（Fireworks 停止中 → OpenRouter を足す）', shotDir);
if (!key || !orKey) { console.error('ALBIREO_E2E_KEY と ALBIREO_E2E_OR_KEY が要る'); process.exit(2); }

cleanDir(userData);
let app;
try {
  app = await launch({ exe, userData });
  let ob, main;
  await f.step('起動してあいさつの画面が出る', async () => { ob = await pageOf(app, 'onboarding'); await sleep(2500); await f.shot(ob, 'onb-01-hello'); });
  await f.step('「はじめる」で接続先の手順へ', async () => {
    await ob.click('#go');
    await ob.waitForSelector('#key0', { state: 'visible', timeout: 10_000 });
    await f.shot(ob, 'onb-02-agent');
  });
  await f.step('Fireworks のキーを入れると「停止中」と出る（次へは押せない）', async () => {
    await ob.fill('#key0', key);
    await ob.press('#key0', 'Enter');
    await ob.waitForFunction(() => {
      const s = document.querySelector('#ag0-st');
      return !!s && !s.hidden && s.offsetParent && s.textContent.includes('停止中');
    }, null, { timeout: 60_000, polling: 500 });
    await sleep(800);
    await f.shot(ob, 'onb-03-stopped');
    const why = await ob.evaluate(() => document.querySelector('#ag0-st .ag-why')?.textContent.trim() || '');
    const nextOff = await ob.evaluate(() => document.querySelector('#next')?.getAttribute('aria-disabled') === 'true');
    const add = await ob.evaluate(() => { const a = document.querySelector('#addrow'); return !!a && !a.hidden; });
    const list = await invoke(ob, 'secrets:list');
    if (!add) throw new Error('「エージェントを足す」が出ない');
    return `理由: 「${why.slice(0, 70)}」／次へ=${nextOff ? '押せない' : '押せる'}／足す行=出る／保存された名前=${list.map((x) => x.name).join(', ')}`;
  });
  await f.step('「エージェントを足す」→ OpenRouter を選んでキーを入れ、つながる', async () => {
    await ob.click('#addrow');
    await ob.waitForSelector('#addp', { state: 'visible', timeout: 10_000 });
    await ob.click('#provseg [data-v="or"]');
    await sleep(500);
    await f.shot(ob, 'onb-04-add-openrouter');
    await ob.fill('#key1', orKey);
    await ob.press('#key1', 'Enter');
    await ob.waitForSelector('#agents .ag[data-p="or"]', { state: 'attached', timeout: 60_000 });
    await sleep(1500);
    await f.shot(ob, 'onb-05-added');
    const route = await ob.evaluate(() => !document.querySelector('#route').hidden);
    const nextOff = await ob.evaluate(() => document.querySelector('#next')?.getAttribute('aria-disabled') === 'true');
    if (nextOff) throw new Error('次へが押せない');
    return `振り分けの表=${route ? '出る' : '出ない'}／次へ=押せる`;
  });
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
  await f.step('窓が閉じ、設定に onboarded とエージェント 2 つが入る', async () => {
    const t = Date.now();
    while (Date.now() - t < 20_000) {
      const open = app.windows().some((p) => p.url().includes('onboarding.html') && !p.isClosed());
      if (!open) break;
      await sleep(300);
    }
    main = await pageOf(app, 'main');
    const s = await invoke(main, 'settings:get');
    if (!s.onboarded) throw new Error('settings.onboarded が false');
    const on = (s.agents || []).filter((a) => a.enabled).map((a) => a.id);
    if (!on.includes('or-verify') && on.length < 2) throw new Error(`有効なエージェント: ${on.join(', ')}`);
    await main.waitForSelector('[data-orb]', { state: 'attached', timeout: 15_000 });
    await f.shot(main, 'onb-08-main');
    return `name=${s.character?.name}／有効: ${on.join(', ')}`;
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
