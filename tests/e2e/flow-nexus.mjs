// e2e 6: Nexus の router（accounts/fireworks/routers/nexus）経由で返事が来る証拠を取る。
//   op run --env-file=<ALBIREO_E2E_KEY=op://…（Nexus の鍵）だけのファイル> -- node tests/e2e/flow-nexus.mjs [exe のパス]
// Nexus の鍵は Nexus router と Claude・GPT だけ使える（既定の ultrafast は 403）。なので、エージェントの組のモデルを nexus に替えて試す。
// 鍵の値は出さない・書かない。結果は docs/verify/results/nexus.json（nexus.md から指す）。
import { join } from 'node:path';
import { Flow, bootstrap, ask, invoke, sleep, writeJson, ROOT } from './lib.mjs';

const exe = process.argv[2];
const key = process.env.ALBIREO_E2E_KEY;
const MODEL = 'accounts/fireworks/routers/nexus';
const f = new Flow('nexus', 'Nexus の router 経由で返事が来る', join(ROOT, 'docs', 'shots', 'G'));
if (!key) { console.error('ALBIREO_E2E_KEY が無い'); process.exit(2); }

let app, main;
try {
  await f.step('Nexus の鍵でオンボーディングを済ませて起動する', async () => { ({ app, main } = await bootstrap({ exe, userData: join(ROOT, 'temporary', 'e2e-nexus-user'), key })); });
  await f.step(`エージェントの組のモデルを ${MODEL} に替える（agent:save）`, async () => {
    const list = await invoke(main, 'agent:list');
    if (!list.length) throw new Error('エージェントの組が無い');
    const next = list.map((a, i) => (i === 0 ? { ...a, model: MODEL } : a));
    await invoke(main, 'agent:save', next);
    const got = await invoke(main, 'agent:list');
    if (got[0].model !== MODEL) throw new Error(`保存されない: ${got[0].model}`);
    return `${got[0].label} → ${got[0].model}`;
  });
  await f.step('パネルを開く', async () => { await main.click('[data-orb]'); await main.waitForSelector('.panel input', { state: 'visible' }); await sleep(600); });
  await f.step('話しかけると Nexus 経由で返事が来る', async () => {
    const r = await ask(main, '「Nexus で届いた」とだけ答えてください。', { timeout: 120_000 });
    await f.shot(main, '60-nexus-reply');
    if (r.error) {
      if (/payment|limit|billing/.test(r.error)) f.notes.push('Nexus の鍵が使用上限・支払いの状態を返した（本体は Anthropic 互換の入口で 402 を受けて「payment」と出す）。鍵の状態は Fireworks の API を直接叩いて確かめる。上限は時間が経つと戻る。');
      throw new Error(`error: ${r.error}`);
    }
    if (r.timeout) throw new Error('120 秒で終わらない');
    if (!r.text.trim()) throw new Error('返事が空');
    return `返事: ${r.text.replace(/\s+/g, ' ').slice(0, 60)} / ${r.ms}ms`;
  });
} catch (e) {
  f.steps.push({ name: '想定外の中断', ok: false, ms: 0, detail: String(e?.message ?? e).slice(0, 300) });
} finally {
  try { await app?.close(); } catch { /* 呼び元で掃除 */ }
}
const out = { ...f.toJSON(), model: MODEL, ranAt: new Date().toISOString() };
writeJson(join(ROOT, 'docs', 'verify', 'results', 'nexus.json'), out);
console.log(f.ok ? 'PASS nexus' : 'FAIL nexus');
process.exit(f.ok ? 0 : 1);
