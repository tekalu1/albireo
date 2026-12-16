// e2e 1: 入れた exe を起動 → オンボーディング（鍵・名前・同意）→ 文字で話しかけて返事が出る。
// 使い方（鍵は op run で環境変数から渡す。値は画面・ログに出さない）:
//   op run --env-file=<op 参照だけのファイル> -- node tests/e2e/flow-text.mjs [exe のパス]
//   env: ALBIREO_E2E_KEY（Fireworks / Nexus のキー）。exe 省略時は開発のビルド（out/）。
import { join } from 'node:path';
import { Flow, launch, pageOf, invoke, sleep, cleanDir, writeJson, ROOT } from './lib.mjs';

const exe = process.argv[2];
const key = process.env.ALBIREO_E2E_KEY;
const shotDir = join(ROOT, 'docs', 'shots', 'G');
const userData = join(ROOT, 'temporary', 'e2e-text-user');
const f = new Flow('text', '入れた exe → オンボーディング → 文字で話しかけて返事', shotDir);
if (!key) { console.error('ALBIREO_E2E_KEY が無い'); process.exit(2); }

cleanDir(userData);
let app;
try {
  app = await launch({ exe, userData });
  let ob, main;
  await f.step('起動してオンボーディングの窓が出る', async () => { ob = await pageOf(app, 'onboarding'); await sleep(2500); await f.shot(ob, '01-onboarding-hello'); });
  await f.step('「はじめる」で接続先の手順へ', async () => {
    await ob.click('#go');
    await ob.waitForSelector('#key0', { state: 'visible', timeout: 10_000 });
    await f.shot(ob, '02-onboarding-agent');
  });
  await f.step('Fireworks のキーを入れて 2 段の確かめが通る', async () => {
    await ob.fill('#key0', key);
    await ob.press('#key0', 'Enter');
    // 通ると手順が進み、#key0 が消えるか、次へが押せる
    await ob.waitForFunction(() => !!window.albireo && document.querySelector('#next') && document.querySelector('#next').getAttribute('aria-disabled') !== 'true', null, { timeout: 40_000 });
    await f.shot(ob, '03-onboarding-key-ok');
    const list = await invoke(ob, 'secrets:list');
    return `secrets:list の名前 = ${list.map((x) => x.name).join(', ')}（値と末尾の文字は出さない）`;
  });
  await f.step('次へ → 名前・声・見た目', async () => {
    await ob.click('#next');
    await ob.waitForSelector('#name', { state: 'visible', timeout: 10_000 });
    await ob.fill('#name', 'アルビレオ');
    await sleep(600);
    await f.shot(ob, '04-onboarding-char');
  });
  await f.step('次へ → 信頼の説明 → 同意して終える', async () => {
    await ob.click('#next');
    await ob.waitForSelector('#agree', { state: 'visible', timeout: 10_000 });
    await sleep(500);
    await f.shot(ob, '05-onboarding-trust');
    await ob.click('#agree');
  });
  await f.step('オンボーディングの窓が閉じ、設定に onboarded が入る', async () => {
    const t = Date.now();
    while (Date.now() - t < 20_000) {
      const open = app.windows().some((p) => p.url().includes('onboarding.html') && !p.isClosed());
      if (!open) break;
      await sleep(300);
    }
    main = await pageOf(app, 'main');
    const s = await invoke(main, 'settings:get');
    if (!s.onboarded) throw new Error('settings.onboarded が false');
    return `name=${s.character?.name}`;
  });
  await f.step('メイン：星を押してパネルが開く', async () => {
    await main.click('[data-orb]');
    await main.waitForSelector('.panel input', { state: 'visible', timeout: 10_000 });
    await sleep(800);
    await f.shot(main, '06-main-panel');
  });
  await f.step('文字で「こんにちは」を送ると AI の返事が字幕に出る', async () => {
    await main.fill('.panel input', 'こんにちは。一言だけ、短く返事をください。');
    await main.press('.panel input', 'Enter');
    await main.waitForFunction(() => {
      const c = [...document.querySelectorAll('.panel .b-caption[data-who=ai]')].pop();
      return !!c && c.textContent.trim().length > 0;
    }, null, { timeout: 60_000 });
    await sleep(1500);
    const text = await main.evaluate(() => [...document.querySelectorAll('.panel .b-caption[data-who=ai]')].pop().textContent.trim());
    await f.shot(main, '07-main-reply');
    return `返事: ${text.slice(0, 80)}`;
  });
  await f.step('会話の履歴に 2 件（人・AI）が残る', async () => {
    const h = await invoke(main, 'agent:history');
    const n = Array.isArray(h) ? h.length : (h?.messages?.length ?? 0);
    if (n < 2) throw new Error(`履歴が ${n} 件`);
    return `${n} 件`;
  });
} catch (e) {
  f.steps.push({ name: '想定外の中断', ok: false, ms: 0, detail: String(e?.message ?? e).slice(0, 300) });
  console.log('NG 中断', e?.message);
} finally {
  try { await app?.close(); } catch { /* 閉じられない場合は呼び元で掃除 */ }
}
writeJson(join(ROOT, 'docs', 'verify', 'results', 'text.json'), f.toJSON());
console.log(f.ok ? 'PASS text' : 'FAIL text');
process.exit(f.ok ? 0 : 1);
