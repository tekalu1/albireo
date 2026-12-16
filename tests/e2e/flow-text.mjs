// e2e 1: 入れた exe を起動 → オンボーディング（鍵・名前・同意）→ 文字で話しかけて返事が出る。
// 使い方（鍵は op run で環境変数から渡す。値は画面・ログに出さない）:
//   op run --env-file=<op 参照だけのファイル> -- node tests/e2e/flow-text.mjs [exe のパス]
//   env: ALBIREO_E2E_KEY（Fireworks / Nexus のキー）。exe 省略時は開発のビルド（out/）。
import { join } from 'node:path';
import { Flow, launch, pageOf, invoke, sleep, cleanDir, writeJson, addFallback, ROOT } from './lib.mjs';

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
  // Fireworks の試験用キーが止まっている（412）ときは、画面の確かめが通らない。その表示を記録し、先は IPC で進める
  let fwOk = false;
  await f.step('Fireworks のキーを入れた後の画面（通る、または止まりの表示）', async () => {
    await ob.fill('#key0', key);
    await ob.press('#key0', 'Enter');
    const r = await ob.waitForFunction(() => {
      const n = document.querySelector('#next');
      const s = document.querySelector('#ag0-st');
      if (s && !s.hidden && s.offsetParent && s.textContent.includes('停止中')) return 'stopped';
      if (n && n.getAttribute('aria-disabled') !== 'true' && !n.hidden) return 'ok';
      const e = document.querySelector('#kf0 .et');
      if (e && e.textContent.trim() && getComputedStyle(e).display !== 'none' && e.offsetParent) return 'fail';
      return false;
    }, null, { timeout: 40_000, polling: 500 }).then((h) => h.jsonValue()).catch(() => 'none');
    await sleep(800);
    await f.shot(ob, '03-onboarding-key-result');
    fwOk = r === 'ok';
    const et = await ob.evaluate(() => document.querySelector('#kf0 .et')?.textContent.trim() || '');
    const adv = await ob.evaluate(() => document.querySelector('#next')?.getAttribute('aria-disabled') !== 'true');
    const add = await ob.evaluate(() => { const a = document.querySelector('#addrow'); return !!a && !a.hidden; });
    const list = await invoke(ob, 'secrets:list');
    if (r === 'ok') return `通った。secrets:list の名前 = ${list.map((x) => x.name).join(', ')}（値と末尾の文字は出さない）`;
    if (r === 'stopped') return `停止中と出た（キーは保存済み）／次へ=${adv ? '押せる' : '押せない（ほかのエージェントを足すまで）'}／足す行=${add ? '出る' : '出ない'}`;
    f.notes.push(`Fireworks のキーの確かめが通らない（${r}）。表示: 「${et.slice(0, 60)}」。次へ=${adv ? '押せる' : '押せない'}、エージェントを足す行=${add ? '出る' : '出ない'}。`
      + ' キーが通らないとオンボーディングを先へ進められず、2 つ目のエージェント（OpenRouter）も足せない（持ち場: F・B）。以降は IPC で進める。');
    return `通らない（${r}）。表示: 「${et.slice(0, 60)}」／次へ=${adv ? '押せる' : '押せない'}／足す行=${add ? '出る' : '出ない'}`;
  });
  const stopped = !fwOk && await ob.evaluate(() => /停止中/.test(document.querySelector('#ag0-st')?.textContent || ''));
  if (stopped) {
    // 停止中でも画面から OpenRouter を足して先へ進める（IPC で飛ばさない）
    await f.step('停止中のまま「エージェントを足す」で OpenRouter を足す', async () => {
      if (!process.env.ALBIREO_E2E_OR_KEY) throw new Error('ALBIREO_E2E_OR_KEY が無い');
      await ob.click('#addrow');
      await ob.waitForSelector('#addp', { state: 'visible', timeout: 10_000 });
      await ob.click('#provseg [data-v="or"]');
      await ob.fill('#key1', process.env.ALBIREO_E2E_OR_KEY);
      await ob.press('#key1', 'Enter');
      await ob.waitForSelector('#agents .ag[data-p="or"]', { state: 'attached', timeout: 60_000 });
      await sleep(1500);
    });
  }
  if (fwOk || stopped) {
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
  } else {
    await f.step('（代替）Fireworks のキーを保管庫へ入れ、OpenRouter を 2 つ目に足して、オンボーディングを IPC で終える', async () => {
      await invoke(ob, 'secrets:set', { name: 'FIREWORKS_API_KEY', value: key });
      if (!process.env.ALBIREO_E2E_OR_KEY) throw new Error('ALBIREO_E2E_OR_KEY が無い');
      const ids = await addFallback(ob, process.env.ALBIREO_E2E_OR_KEY);
      await invoke(ob, 'onboarding:finish').catch(() => { /* 窓が閉じて応答が返らないことがある */ });
      return `エージェント: ${ids.join(', ')}`;
    });
  }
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
    await main.evaluate(() => { window.__issues = []; window.albireo.on('agent:fireworksIssue', (i) => window.__issues.push(i)); });
    await main.fill('.panel input', 'こんにちは。一言だけ、短く返事をください。');
    await main.press('.panel input', 'Enter');
    await main.waitForFunction(() => {
      const c = [...document.querySelectorAll('.panel .b-caption[data-who=ai]')].pop();
      return !!c && c.textContent.trim().length > 0;
    }, null, { timeout: 60_000 });
    await sleep(1500);
    const text = await main.evaluate(() => [...document.querySelectorAll('.panel .b-caption[data-who=ai]')].pop().textContent.trim());
    await f.shot(main, '07-main-reply');
    const issues = await main.evaluate(() => window.__issues);
    return `返事: ${text.slice(0, 80)}／Fireworks の口座の通知: ${issues.length ? issues.join(',') : 'なし'}`;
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
