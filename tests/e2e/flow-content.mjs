// e2e 5: コンテンツの窓（AI が窓を出す → 人が固定 → AI が閉じても残る → 人が書き込みを AI へ返す → 返事が来る）。
//   op run --env-file=<op 参照だけのファイル> -- node tests/e2e/flow-content.mjs [exe のパス]
// 窓は見えない（hook.cjs で全部 不透明度 0・焦点なし）。画面写しは Playwright の page.screenshot（CDP）。
import { join } from 'node:path';
import { Flow, bootstrap, ask, invoke, pageOf, sleep, writeJson, ROOT } from './lib.mjs';

const exe = process.argv[2];
const key = process.env.ALBIREO_E2E_KEY;
const f = new Flow('content', 'コンテンツの窓：AI が出す・人が固定・書き込みを返す', join(ROOT, 'docs', 'shots', 'G'));
if (!key) { console.error('ALBIREO_E2E_KEY が無い'); process.exit(2); }

let app, main, overlay;
try {
  await f.step('起動してオンボーディングを済ませる', async () => { ({ app, main } = await bootstrap({ exe, userData: join(ROOT, 'temporary', 'e2e-content-user'), key })); });
  await f.step('パネルを開く', async () => { await main.click('[data-orb]'); await main.waitForSelector('.panel input', { state: 'visible' }); await sleep(600); });

  let r;
  await f.step('「表の窓を出して」で content_open が呼ばれ、窓が 1 枚出る', async () => {
    r = await ask(main, 'content_open の道具で、kind が table の窓を 1 枚出してください。題は「見積もり比べ」、columns は ["社","金額"]、rows は [["A社",100],["B社",80]]、sum は true。出したら「出しました」とだけ答えてください。', { timeout: 120_000 });
    if (r.error) throw new Error(`error: ${r.error}`);
    if (r.timeout) throw new Error('120 秒で終わらない');
    if (!r.tools.some((n) => n.includes('content_open'))) throw new Error(`content_open が呼ばれない（${r.tools.join(', ') || '道具なし'}）`);
    await sleep(1200);
    const list = await invoke(main, 'content:list');
    if (list.length !== 1) throw new Error(`窓の数 ${list.length}`);
    return `窓: ${list[0].id} ${list[0].kind}「${list[0].title}」 / ${r.ms}ms`;
  });
  await f.step('透明な窓（content.html）が出て、その中に窓の見出しがある', async () => {
    overlay = await pageOf(app, 'content', 15_000);
    await overlay.waitForSelector('.b-win', { state: 'attached', timeout: 10_000 });
    await sleep(900);
    await f.shot(overlay, '50-content-table');
    const n = await overlay.locator('.b-win').count();
    return `.b-win ${n} 枚`;
  });
  await f.step('人が固定する（content:pin）と pinned になる', async () => {
    const [w] = await invoke(main, 'content:list');
    await invoke(overlay, 'content:pin', { id: w.id, pinned: true });
    const [w2] = await invoke(main, 'content:list');
    if (!w2.pinned) throw new Error('pinned にならない');
    return `${w2.id} pinned`;
  });
  await f.step('AI が「全部閉じて」と言われても、固定した窓は残る', async () => {
    const q = await ask(main, 'content_close の道具を、id を付けずに呼んで、固定していない窓を全部閉じてください。結果をそのまま 1 行で答えてください。', { timeout: 120_000 });
    if (q.error) throw new Error(`error: ${q.error}`);
    if (!q.tools.some((n) => n.includes('content_close'))) throw new Error(`content_close が呼ばれない（${q.tools.join(', ') || '道具なし'}）`);
    await sleep(1500);
    const list = await invoke(main, 'content:list');
    if (list.length !== 1) throw new Error(`固定した窓が消えた／余った（${list.length} 枚）`);
    return `残った: ${list[0].id}（${q.text.slice(0, 60)}）`;
  });
  await f.step('人が固定を外すと、AI が閉じられる（星へ戻る）', async () => {
    const [w] = await invoke(main, 'content:list');
    await invoke(overlay, 'content:pin', { id: w.id, pinned: false });
    const q = await ask(main, 'content_close の道具を、id を付けずに呼んでください。', { timeout: 120_000 });
    if (q.error) throw new Error(`error: ${q.error}`);
    await sleep(2500);
    const list = await invoke(main, 'content:list');
    if (list.length !== 0) throw new Error(`まだ ${list.length} 枚ある`);
    return `閉じた / ${q.ms}ms`;
  });

  await f.step('画像の窓（annotate・demo=lp）を出す', async () => {
    const q = await ask(main, 'content_open の道具で demo が "lp"、kind が "annotate" の窓を出してください。出したら「出しました」とだけ答えてください。', { timeout: 120_000 });
    if (q.error) throw new Error(`error: ${q.error}`);
    await sleep(1500);
    const list = await invoke(main, 'content:list');
    if (!list.length) throw new Error(`窓が出ない（道具: ${q.tools.join(', ') || 'なし'}）`);
    overlay = await pageOf(app, 'content', 10_000);
    await sleep(900);
    await f.shot(overlay, '51-content-annotate');
    return `窓: ${list.map((w) => `${w.id}:${w.kind}`).join(', ')}`;
  });
  await f.step('人の書き込みを送る（content:sendAnnotation の IPC）と、AI が受けて返事をする', async () => {
    const [w] = await invoke(main, 'content:list');
    // 返事の流れを先に拾う（送ると本体が新しいターンを始める）
    await main.evaluate(() => {
      window.__ann = { events: [], done: false };
      window.albireo.on('agent:stream', (e) => { window.__ann.events.push(e); if (e.type === 'end' || e.type === 'error') window.__ann.done = true; });
    });
    // 8×8 の合成 PNG は Anthropic 系（OpenRouter 経由）が「Could not process image」で断るので、窓の本物の画面写しを使う
    const png = 'data:image/png;base64,' + (await overlay.screenshot()).toString('base64');
    const res = await invoke(overlay, 'content:sendAnnotation', {
      id: w.id, png, count: 1, note: 'これは通しの確かめです。道具は使わず、「受け取りました」とだけ答えてください。',
      comments: [{ no: 1, text: '見出しをもっと大きく', x: 0.3, y: 0.2, w: 0, h: 0 }],
    });
    if (!res?.ok) throw new Error(`送れない: ${JSON.stringify(res)}`);
    const t0 = Date.now();
    while (Date.now() - t0 < 120_000 && !(await main.evaluate(() => window.__ann.done))) await sleep(500);
    const ann = await main.evaluate(() => window.__ann);
    const end = ann.events.find((e) => e.type === 'end');
    const err = ann.events.find((e) => e.type === 'error');
    if (err) throw new Error(`error: ${err.message}`);
    if (!end) throw new Error('120 秒で返事が終わらない');
    if (!String(end.text ?? '').trim()) throw new Error('返事が空');
    await f.shot(main, '52-content-reply');
    return `返事: ${String(end.text).replace(/\s+/g, ' ').slice(0, 80)}`;
  });

  // 窓の中の操作（CDP のマウス・キー。OS の入力は使わない）：四角を引く → ひとこと → 窓の「送る」→ AI の線が画面に見えるか
  await f.step('窓の中で四角を引き、ひとこと書いて「送る」→ AI が線を描き、それが画面に見える（層の不透明度・見える位置）', async () => {
    const [w] = await invoke(main, 'content:list');
    const sel = (s) => `.cw[data-id="${w.id}"] ${s}`;
    const vis = (id) => {
      const win = document.querySelector(`.cw[data-id="${id}"]`);
      if (!win) return { gone: true };
      const cv = win.querySelector('.canvas').getBoundingClientRect();
      const ov = win.querySelector('.ov'), g = win.querySelector('[data-am]');
      const cs = (el) => getComputedStyle(el);
      const paths = [...g.children];
      const inside = paths.filter((p) => { const r = p.getBoundingClientRect(); return r.width + r.height > 2 && r.right > cv.left && r.left < cv.right && r.bottom > cv.top && r.top < cv.bottom; }).length;
      let op = 1; for (let el = g; el && el !== document.body; el = el.parentElement) op *= +cs(el).opacity;
      return { n: paths.length, inside, op: +op.toFixed(2), ovVis: cs(ov).visibility };
    };
    overlay = await pageOf(app, 'content', 10_000);
    const before = await overlay.evaluate(vis, w.id);
    await overlay.click(sel('.tools-seg [data-v="rect"]'));
    const st = await overlay.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, sel('.stage'));
    const [x0, y0, x1, y1] = [0.15, 0.2, 0.75, 0.32];
    await overlay.mouse.move(st.x + st.w * x0, st.y + st.h * y0);
    await overlay.mouse.down();
    await overlay.mouse.move(st.x + st.w * (x0 + x1) / 2, st.y + st.h * (y0 + y1) / 2, { steps: 4 });
    await overlay.mouse.move(st.x + st.w * x1, st.y + st.h * y1, { steps: 4 });
    await overlay.mouse.up();
    await overlay.fill(sel('.foot input'), '見出しの色を変えて、少し大きくしてください。');
    await sleep(300);
    await f.shot(overlay, '53-content-drawn');
    await main.evaluate(() => { window.__ann = { events: [], done: false }; window.__annOff?.(); window.__annOff = window.albireo.on('agent:stream', (e) => { window.__ann.events.push(e); if (e.type === 'end' || e.type === 'error') window.__ann.done = true; }); });
    const t0 = Date.now();
    await overlay.click(sel('[data-act="send"]'));
    while (Date.now() - t0 < 120_000 && !(await main.evaluate(() => window.__ann.done))) await sleep(300);
    const ann = await main.evaluate(() => window.__ann);
    await sleep(4000);
    const after = await overlay.evaluate(vis, w.id);
    await f.shot(overlay, '54-content-ai-line');
    const tools = ann.events.filter((e) => e.type === 'tool' && e.phase === 'start').map((e) => e.name);
    const end = ann.events.find((e) => e.type === 'end'), err = ann.events.find((e) => e.type === 'error');
    if (err) throw new Error(`error: ${err.message}（道具: ${tools.join(', ') || 'なし'}）`);
    if (!end) throw new Error('120 秒で返事が終わらない');
    if (!tools.includes('content_draw')) throw new Error(`content_draw が呼ばれない（道具: ${tools.join(', ') || 'なし'}／返事: ${String(end.text).slice(0, 80)}）`);
    const seen = !after.gone && after.inside > (before.inside ?? 0) && after.op > 0.5 && after.ovVis === 'visible';
    if (!seen) throw new Error(`線が画面に見えない（前 ${JSON.stringify(before)}／後 ${JSON.stringify(after)}）`);
    return `AI の線が見える：枠の中の線 ${before.inside}→${after.inside} 本・層の不透明度 ${after.op}・${((Date.now() - t0) / 1000).toFixed(1)} 秒・道具 ${tools.join(' → ')}`;
  });
} catch (e) {
  f.steps.push({ name: '想定外の中断', ok: false, ms: 0, detail: String(e?.message ?? e).slice(0, 300) });
} finally {
  try { await app?.close(); } catch { /* 呼び元で掃除 */ }
}
writeJson(join(ROOT, 'docs', 'verify', 'results', 'content.json'), f.toJSON());
console.log(f.ok ? 'PASS content' : 'FAIL content');
process.exit(f.ok ? 0 : 1);
