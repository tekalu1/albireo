// e2e 3: ブラウザー（専用ブラウザーを裏で操作）。文字で頼み、browser_* の道具が呼ばれ、ページの中身を答える。
//   op run --env-file=<op 参照だけのファイル> -- node tests/e2e/flow-browser.mjs [exe のパス]
import { join } from 'node:path';
import { Flow, bootstrap, ask, sleep, writeJson, ROOT } from './lib.mjs';

const exe = process.argv[2];
const key = process.env.ALBIREO_E2E_KEY;
const f = new Flow('browser', 'ブラウザーを裏で操作して答える', join(ROOT, 'docs', 'shots', 'G'));
if (!key) { console.error('ALBIREO_E2E_KEY が無い'); process.exit(2); }

let app, main;
try {
  await f.step('起動してオンボーディングを済ませる', async () => { ({ app, main } = await bootstrap({ exe, userData: join(ROOT, 'temporary', 'e2e-browser-user'), key })); });
  await f.step('パネルを開く', async () => { await main.click('[data-orb]'); await main.waitForSelector('.panel input', { state: 'visible' }); await sleep(600); });
  let r;
  await f.step('「example.com を開いて見出しを答えて」で browser_open が呼ばれる', async () => {
    r = await ask(main, '専用ブラウザーで https://example.com を開いて、ページの一番大きい見出しの文字だけ答えてください。', { timeout: 120_000 });
    await f.shot(main, '30-browser-reply');
    if (r.error) throw new Error(`error: ${r.error}`);
    if (r.timeout) throw new Error('120 秒で終わらない');
    if (!r.tools.some((n) => n.includes('browser_open'))) throw new Error(`browser_open が呼ばれない（呼ばれた道具: ${r.tools.join(', ') || 'なし'}）`);
    return `道具: ${r.tools.join(', ')} / ${r.ms}ms`;
  });
  await f.step('返事にページの見出し（Example Domain）が入る', async () => {
    if (!r || !/Example Domain/i.test(r.text)) throw new Error(`返事: ${(r?.text ?? '').slice(0, 120)}`);
    return `返事: ${r.text.slice(0, 80)}`;
  });
  await f.step('停止（agent:stop）が通り、状態が戻る', async () => {
    await main.evaluate(() => window.albireo.invoke('agent:stop'));
    await sleep(500);
  });
} catch (e) {
  f.steps.push({ name: '想定外の中断', ok: false, ms: 0, detail: String(e?.message ?? e).slice(0, 300) });
} finally {
  try { await app?.close(); } catch { /* 呼び元で掃除 */ }
}
writeJson(join(ROOT, 'docs', 'verify', 'results', 'browser.json'), f.toJSON());
console.log(f.ok ? 'PASS browser' : 'FAIL browser');
process.exit(f.ok ? 0 : 1);
