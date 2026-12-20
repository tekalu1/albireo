// e2e: UX 改善の Step 1〜4 を、この PC で本物の Electron（out/ のビルド）を起動して通しで確かめ、画面を撮る。
//   npm run build && env -u ELECTRON_RUN_AS_NODE node tests/e2e/flow-ux-improve.mjs [写しの置き場]
//   既定の置き場: OS の一時フォルダーの albireo-e2e-ux-shots（引数か ALBIREO_E2E_SHOTS で替えられる）
// AI は 127.0.0.1 に立てた OpenAI 互換の模擬サーバー（SSE で [[tone:…]] を割って流す。届いた頼みと添付の画像を記録する）。
// 本物の agent:send / content:send から Pleiad Agent を通って模擬サーバーへ届く。外の AI・鍵は使わない。
// 窓は見えない（hook.cjs で不透明度 0）。OS のマウス・焦点・Esc は奪わない（hook-ux.cjs）。押す・引く・打つは CDP で窓の中へ直に送る。
// 確かめること:
//   Step 1  星の区切り待ちの弧・[[tone:highlight|alert|ask]] の吹き出しの枠（字幕・thread.jsonl に印を残さない）・返事待ちの青枠と、話し始めでの解除
//   Step 2  デスクトップのオーバーレイ：指差し（point）・8 色の印（replace / append）・パレットの隠す・消去
//   Step 3  プレビュー窓：長いコードの画面外の行へ自動スクロール・ステップの札・スクロールに追従・AI の印は送らない・
//           Markdown・HTML・画像の 8 色・listContent の step と focus・replace で次のステップ
//   Step 4  星の横の道具の「画面に描き込む」→ えんぴつと枠を人が描く → Esc → 入力欄から送ると画像付きで AI に届き、縮み絵が出て、線が消える
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync, existsSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Flow, bootstrap, invoke, pageOf, sleep, writeJson, ROOT } from './lib.mjs';

process.env.NODE_OPTIONS = `--require=${join(ROOT, 'tests', 'e2e', 'hook-ux.cjs')}${process.env.NODE_OPTIONS ? ` ${process.env.NODE_OPTIONS}` : ''}`;
const SHOTS = resolve(process.argv[2] ?? process.env.ALBIREO_E2E_SHOTS ?? join(tmpdir(), 'albireo-e2e-ux-shots'));
const WORK = join(tmpdir(), `albireo-e2e-ux-${process.pid}`);
const FIX = join(ROOT, 'tests', 'e2e', 'content-fixtures');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(WORK, { recursive: true });

class UxFlow extends Flow {
  /** 置き場の決まった名前（01-step1-countdown.png など）で撮る */
  async shot(page, name, opts = {}) {
    const file = `${name}.png`;
    try {
      await page.screenshot({ path: join(this.shotDir, file), ...opts });
      this.shots.push(file);
    } catch (e) {
      this.notes.push(`画面写し ${file} が撮れない: ${String(e?.message ?? e).split('\n')[0]}`);
      throw e;
    }
  }
}
const f = new UxFlow('ux', 'UX 改善 Step 1〜4（星と吹き出し・画面の指差しと書き込み・プレビュー窓の AI の層・人の画面メモ）', SHOTS);

// ---------- 模擬の AI（OpenAI 互換・SSE） ----------
const replies = [];      // 次の頼みで返す差分の列（無ければ DEFAULT）
const received = [];     // 届いた頼み（本文・画像の数）
const DEFAULT = ['わかりました。'];
const lastUser = (messages) => {
  const users = (messages ?? []).filter((m) => m.role === 'user');
  const texts = users.flatMap((m) => (typeof m.content === 'string' ? [m.content] : (m.content ?? []).filter((c) => c.type === 'text').map((c) => c.text)));
  return texts.at(-1) ?? '';
};
const imagesOf = (messages) => (messages ?? []).flatMap((m) => (Array.isArray(m.content) ? m.content : []))
  .filter((c) => c.type === 'image_url').map((c) => String(c.image_url?.url ?? c.image_url ?? ''));
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', async () => {
    if (req.method === 'GET' && req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [{ id: 'mock-model', object: 'model' }] }));
      return;
    }
    if (!req.url.endsWith('/chat/completions')) { res.writeHead(404); res.end(); return; }
    let json = {};
    try { json = JSON.parse(body); } catch { /* 空 */ }
    // 返事は差分の列か { chunks, gap }（gap は差分の間の待ち ms。[[point:N]] の指差しが順に動くのを見る）
    const next = replies.shift() ?? DEFAULT;
    const chunks = Array.isArray(next) ? next : next.chunks;
    const gap = Array.isArray(next) ? 60 : next.gap ?? 60;
    const images = imagesOf(json.messages);
    received.push({ at: Date.now(), stream: !!json.stream, text: lastUser(json.messages), images: images.length, imageHeads: images.map((u) => u.slice(0, 40)), reply: chunks.join('') });
    // 添付の画像は取り出して残す（検品用）
    images.forEach((u, i) => {
      const m = /^data:image\/png;base64,(.*)$/s.exec(u);
      if (m) writeFileSync(join(SHOTS, `mock-received-${received.length}-${i + 1}.png`), Buffer.from(m[1], 'base64'));
    });
    const base = { id: `chatcmpl-${received.length}`, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: 'mock-model' };
    if (!json.stream) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ...base, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: chunks.join('') }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    send({ ...base, choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] });
    for (const c of chunks) {
      await sleep(gap);
      send({ ...base, choices: [{ index: 0, delta: { content: c }, finish_reason: null }] });
    }
    send({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: chunks.length, total_tokens: chunks.length + 1 } });
    res.write('data: [DONE]\n\n');
    res.end();
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;

// ---------- 手助け ----------
const call = (app, name, ...args) => app.evaluate(async (_e, [n, a]) => globalThis.__albireoContent[n](...a), [name, args]);
const ov = (app, name, ...args) => app.evaluate(async (_e, [n, a]) => globalThis.__albireoOverlay[n](...a), [name, args]);
const emit = (app, channel, payload) => app.evaluate(({ BrowserWindow }, [c, p]) => {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(c, p);
}, [channel, payload]);
async function waitFor(fn, { timeout = 15_000, every = 200, what = '条件' } = {}) {
  const t = Date.now();
  let last;
  while (Date.now() - t < timeout) {
    last = await fn().catch((e) => { last = e; return undefined; });
    if (last) return last;
    await sleep(every);
  }
  throw new Error(`${what} が ${timeout}ms で満たされない`);
}
/** オーバーレイの窓（overlay.html）。閉じて作り直されることがあるので、毎回探す */
async function overlayPage(app, timeout = 10_000) {
  return waitFor(async () => app.windows().find((p) => !p.isClosed() && p.url().includes('/overlay.html')), { timeout, what: 'オーバーレイの窓' });
}
/** 見えているプレビューの窓（タブのあるもの） */
async function previewPage(app) {
  return waitFor(async () => {
    for (const p of app.windows()) {
      if (p.isClosed() || !p.url().includes('/preview-window.html')) continue;
      if (await p.locator('.pw-tab').count().catch(() => 0)) return p;
    }
    return undefined;
  }, { timeout: 20_000, what: 'プレビューの窓' });
}
const frameOf = (page, id) => page.frames().find((fr) => fr.url().includes(`path=${id}`));
/** PNG の中の、不透明でそれなりに明るい画素の数（星の描画・弧の有無を見る）。region は {x,y,w,h}（画素） */
async function brightPixels(page, png, region) {
  return page.evaluate(async ([b64, r]) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext('2d');
    g.drawImage(bmp, 0, 0);
    const R = r ?? { x: 0, y: 0, w: bmp.width, h: bmp.height };
    const d = g.getImageData(R.x, R.y, R.w, R.h).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 60 && d[i] + d[i + 1] + d[i + 2] > 180) n++;
    return { n, w: bmp.width, h: bmp.height };
  }, [png.toString('base64'), region ?? null]);
}
/** 頼みを送り、end まで待つ（本物の agent:send）。返り値は流れの出来事と end の本文・調子 */
async function askAgent(main, text, timeout = 60_000) {
  return main.evaluate(([q, tm]) => new Promise((resolve) => {
    const events = [];
    let off = () => {};
    const done = (x) => { off(); resolve({ events, ...x }); };
    off = window.albireo.on('agent:stream', (e) => {
      events.push(e);
      if (e.type === 'end') done({ text: e.text, tone: e.tone });
      else if (e.type === 'error') done({ error: e.message });
    });
    window.albireo.invoke('agent:send', { text: q, via: 'text' }).catch((e) => done({ error: String(e) }));
    setTimeout(() => done({ timeout: true }), tm);
  }), [text, timeout]);
}
/** 読み上げが終わって待機に戻るまで待つ（字幕が返事の全文になり、返事の調子が吹き出しに当たる） */
const settled = (main) => waitFor(async () => main.evaluate(() => { const S = window.__albireoMain.S; return !S.running && (S.view === 'on' || S.view === 'muted'); }), { what: '待機に戻る', timeout: 60_000 });
const bubbleTone = (main) => main.evaluate(() => document.querySelector('[data-bubble]')?.dataset.tone ?? 'normal');
const capText = (main) => main.evaluate(() => (document.querySelector('[data-cap]')?.textContent ?? ''));
/** 星（とその横の吹き出し）の辺りを撮る範囲 */
async function orbClip(main, pad = 24) {
  return main.evaluate((pad) => {
    const els = ['[data-orb]', '[data-bubble]'].map((s) => document.querySelector(s)).filter((e) => e && e.getClientRects().length);
    const rs = els.map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height);
    const x0 = Math.min(...rs.map((r) => r.left)), y0 = Math.min(...rs.map((r) => r.top));
    const x1 = Math.max(...rs.map((r) => r.right)), y1 = Math.max(...rs.map((r) => r.bottom));
    const x = Math.max(0, x0 - pad), y = Math.max(0, y0 - pad);
    return { x, y, width: Math.min(innerWidth - x, x1 - x0 + pad * 2), height: Math.min(innerHeight - y, y1 - y0 + pad * 2) };
  }, pad);
}

let app;
try {
  const userData = join(WORK, 'user');
  let main;
  await f.step('起動し、AI を模擬サーバー（127.0.0.1）につなぐ', async () => {
    ({ app, main } = await bootstrap({ userData, key: 'fw-dummy-not-used', env: { ALBIREO_E2E_CONTENT: '1', ALBIREO_E2E_OVERLAY: '1' } }));
    await invoke(main, 'secrets:set', { name: 'MOCK_API_KEY', value: 'mock-key' });
    const s = await invoke(main, 'settings:get');
    const agents = s.agents.map((a) => ({
      id: a.id, kind: a.kind, label: a.label, model: a.model, enabled: false, level: a.level,
      ...(a.baseUrl ? { baseUrl: a.baseUrl } : {}), ...(a.secretRef ? { secretRef: a.secretRef } : {}),
    }));
    agents.unshift({ id: 'mock', kind: 'openai-compatible', label: '模擬', model: 'mock-model', enabled: true, level: 1, baseUrl: `http://127.0.0.1:${PORT}/v1`, secretRef: 'MOCK_API_KEY' });
    await invoke(main, 'agent:save', agents);
    for (let i = 0; i < 50 && !(await app.evaluate(() => !!globalThis.__albireoContent && !!globalThis.__albireoOverlay)); i++) await sleep(200);
    // 声で読むと字幕が区切りごとになる。文字だけの返事にして、吹き出しの枠を確かめる
    await main.evaluate(() => window.__albireoMain.setMuted(true, { silent: true }));
    await main.setViewportSize(await main.evaluate(() => ({ width: innerWidth, height: innerHeight })));
    return `模擬 AI http://127.0.0.1:${PORT}/v1・main ${main.url().split('?')[0]}`;
  });

  // ================= Step 1 =================
  await f.step('Step 1: 無音待ちのカウントダウンの弧（voice:turn progress 0.6）が星に描かれる', async () => {
    // 起動の挨拶（win:greet）の吹き出しが消えてから撮る。聞いている間は消えないため、先に待つ
    await waitFor(async () => !(await capText(main)).trim(), { what: '挨拶の吹き出しが消える', timeout: 30_000 }).catch(() => {});
    await main.evaluate(() => window.__albireoMain.setMuted(false, { silent: true, send: false }));
    await emit(app, 'app:state', { state: 'listening' });
    await sleep(900);
    const clip = await orbClip(main);
    const before = await brightPixels(main, await main.screenshot({ clip }));
    await emit(app, 'voice:turn', { progress: 0.6 });
    await sleep(900);
    const png = await main.screenshot({ clip });
    // 吹き出しの無い星だけの範囲は小さいので、残す写しは星の周りを広めに取る（判定は星の範囲の画素で行う）
    writeFileSync(join(SHOTS, '01-step1-countdown.png'), await main.screenshot({ clip: await orbClip(main, 140) }));
    f.shots.push('01-step1-countdown.png');
    const after = await brightPixels(main, png);
    const view = await main.evaluate(() => window.__albireoMain.S.view);
    await emit(app, 'voice:turn', { progress: null });
    await emit(app, 'app:state', { state: 'on' });
    await main.evaluate(() => window.__albireoMain.setMuted(true, { silent: true, send: false }));
    if (view !== 'listening') throw new Error(`状態 ${view}`);
    if (after.n < 200) throw new Error(`星が描かれていない（明るい画素 ${after.n}）`);
    if (after.n <= before.n * 1.03) throw new Error(`弧が増えていない（前 ${before.n} → 後 ${after.n}）`);
    return `明るい画素 ${before.n} → ${after.n}（弧の分だけ増えた）`;
  });

  const threadHasTag = () => {
    const file = join(userData, 'thread.jsonl');
    return existsSync(file) && readFileSync(file, 'utf8').includes('[[tone:') ? 'tag' : existsSync(file) ? 'clean' : 'none';
  };
  await f.step('Step 1: [[tone:highlight]] を割って流す → 字幕にも thread.jsonl にも印が残らず、吹き出しが金枠（highlight）', async () => {
    replies.push(['[[to', 'ne:high', 'light]]結論：', '金曜に出荷できます。', '在庫は足りています。']);
    const r = await askAgent(main, '出荷はいつできる？');
    if (r.error || r.timeout) throw new Error(`返事: ${r.error ?? 'timeout'}`);
    await settled(main);
    const deltas = r.events.filter((e) => e.type === 'delta').map((e) => e.text).join('');
    await waitFor(async () => (await bubbleTone(main)) === 'highlight', { what: '吹き出しの highlight', timeout: 8000 });
    const cap = await capText(main);
    await sleep(500);
    await f.shot(main, '02-step1-highlight', { clip: await orbClip(main) });
    if (/\[\[?tone:/i.test(r.text + deltas + cap)) throw new Error(`印が漏れた: ${r.text} / ${cap}`);
    if (r.tone !== 'highlight') throw new Error(`end の tone ${r.tone}`);
    if (threadHasTag() !== 'clean') throw new Error(`thread.jsonl: ${threadHasTag()}`);
    return `字幕「${cap.trim()}」・end.tone=${r.tone}・thread.jsonl に印なし`;
  });

  await f.step('Step 1: [[tone:alert]] → 吹き出しが赤枠（alert）、星は困り眉', async () => {
    replies.push(['[[tone:al', 'ert]]このまま上書きすると、', '元のファイルは消えます。']);
    const r = await askAgent(main, 'このファイルを上書きして');
    if (r.error || r.timeout) throw new Error(`返事: ${r.error ?? 'timeout'}`);
    await settled(main);
    await waitFor(async () => (await bubbleTone(main)) === 'alert', { what: '吹き出しの alert', timeout: 8000 });
    await sleep(700);
    await f.shot(main, '03-step1-alert', { clip: await orbClip(main) });
    const cap = await capText(main);
    if (/tone:/i.test(cap) || threadHasTag() !== 'clean') throw new Error('印が漏れた');
    return `字幕「${cap.trim()}」・end.tone=${r.tone}`;
  });

  await f.step('Step 1: 末尾の [[tone:ask]] → 返事の後も吹き出しが青枠（ask）で残り、人が話し始めると解ける', async () => {
    // 文の頭ではなく返事の末尾に印を置いて終える（flush で調子に反映する補強の確かめ）
    replies.push(['見出しの誤字を 2 か所見つけました。', '直しますか？', '[[tone:', 'ask]]']);
    const r = await askAgent(main, '誤字を探して');
    if (r.error || r.timeout) throw new Error(`返事: ${r.error ?? 'timeout'}`);
    await settled(main);
    await waitFor(async () => (await bubbleTone(main)) === 'ask', { what: '吹き出しの ask', timeout: 8000 });
    // 星だけのときの返事は読む時間の後に消えるが、返事待ちは消えない
    await sleep(9000);
    const still = await bubbleTone(main);
    const awaiting = await main.evaluate(() => window.__albireoMain.S.await);
    const visible = await main.evaluate(() => { const b = document.querySelector('[data-bubble]'); return !!b && getComputedStyle(b).opacity !== '0' && b.getClientRects().length > 0; });
    await f.shot(main, '04-step1-ask-await', { clip: await orbClip(main) });
    const cap = await capText(main);
    // 人が話し始めた（聞いている状態に入った）ら、返事待ちを解く
    await main.evaluate(() => window.__albireoMain.setMuted(false, { silent: true, send: false }));
    await emit(app, 'app:state', { state: 'listening' });
    await sleep(600);
    const after = await bubbleTone(main);
    const awaitAfter = await main.evaluate(() => window.__albireoMain.S.await);
    await emit(app, 'app:state', { state: 'on' });
    await main.evaluate(() => window.__albireoMain.setMuted(true, { silent: true, send: false }));
    await sleep(600);
    if (still !== 'ask' || !awaiting || !visible) throw new Error(`9 秒後 tone=${still} await=${awaiting} visible=${visible}`);
    if (after === 'ask' || awaitAfter) throw new Error(`話し始めても解けない tone=${after}`);
    if (r.tone !== 'ask' || /tone:/i.test(cap + r.text)) throw new Error(`end.tone=${r.tone} 字幕「${cap}」`);
    return `9 秒後も ask で残る → 話し始めると解除（tone=${after}）・字幕「${cap.trim()}」`;
  });

  // ================= Step 2 =================
  let ovp;
  await f.step('Step 2: mode point（軽い指差し）→ ゴーストと光の枠が出て、星の目線が向く', async () => {
    const looks = await main.evaluate(() => { window.__looks = []; window.albireo.on('computer:look', (p) => window.__looks.push(p)); return true; });
    const msg = await ov(app, 'annotate', { mode: 'point', marks: [{ shape: 'rect', color: 'blue', x: 0.62, y: 0.3, w: 0.16, h: 0.12, label: 'ここを押します' }] });
    ovp = await overlayPage(app);
    await ovp.waitForLoadState('domcontentloaded');
    await sleep(1200);
    const st = await ov(app, 'state');
    const got = await main.evaluate(() => window.__looks);
    await f.shot(ovp, '05a-step2-point');
    if (!st.pointing) throw new Error(`pointing=${st.pointing}`);
    if (!looks || !got.some((p) => p && Number.isFinite(p.x))) throw new Error(`computer:look が届かない ${JSON.stringify(got)}`);
    return `${msg}・目線 ${JSON.stringify(got.at(-1))}`;
  });

  await f.step('Step 2: mode replace / append で 8 色の pencil・rect・circle・arrow・underline・comment を二重線とピル札・上部パレット付きで描く', async () => {
    await ov(app, 'annotate', { mode: 'replace', marks: [
      { shape: 'rect', color: 'red', x: 0.06, y: 0.12, w: 0.2, h: 0.14, label: '赤い枠' },
      { shape: 'circle', color: 'orange', x: 0.32, y: 0.12, w: 0.14, h: 0.16, label: '丸で囲む' },
      { shape: 'arrow', color: 'yellow', x: 0.55, y: 0.18, x2: 0.7, y2: 0.3, label: '矢印' },
      { shape: 'underline', color: 'green', x: 0.06, y: 0.42, w: 0.24 },
    ] });
    await ov(app, 'annotate', { mode: 'append', marks: [
      { shape: 'pencil', color: 'blue', x: 0.36, y: 0.5, points: [[0.36, 0.5], [0.4, 0.44], [0.44, 0.52], [0.48, 0.45], [0.52, 0.53]] },
      { shape: 'comment', color: 'purple', x: 0.6, y: 0.48, label: 'ここに説明の札' },
      { shape: 'rect', color: 'pink', x: 0.76, y: 0.12, w: 0.16, h: 0.18, label: 'ピンク' },
      { shape: 'circle', color: 'ink', x: 0.78, y: 0.44, w: 0.12, h: 0.14, label: '墨' },
    ] });
    ovp = await overlayPage(app);
    await waitFor(async () => (await ovp.locator('#pal').isVisible()), { what: 'パレット' });
    await sleep(1400);
    const st = await ov(app, 'state');
    const dom = await ovp.evaluate(() => {
      const svg = document.querySelector('#board svg');
      const strokes = new Set([...(svg?.querySelectorAll('[stroke]') ?? [])].map((e) => e.getAttribute('stroke')));
      return { paths: svg?.querySelectorAll('path, rect, ellipse, line, polyline').length ?? 0, strokes: [...strokes], text: svg?.textContent ?? '', pal: !document.querySelector('#pal').hidden, chips: document.querySelectorAll('#colors [data-color]').length };
    });
    await f.shot(ovp, '05-step2-overlay-marks');
    const colors = new Set(st.board.ai.map((m) => m.color));
    const shapes = new Set(st.board.ai.map((m) => m.shape));
    if (st.board.ai.length !== 8 || colors.size !== 8 || shapes.size !== 6) throw new Error(`印 ${st.board.ai.length}・色 ${colors.size}・形 ${shapes.size}`);
    if (!dom.pal || dom.chips !== 8 || dom.paths < 16 || !dom.text.includes('ここに説明の札')) throw new Error(JSON.stringify(dom));
    return `印 8（色 8・形 6）・SVG の線 ${dom.paths}・線の色 ${dom.strokes.length} 種・パレットの色 ${dom.chips}`;
  });

  await f.step('Step 2: パレットの「隠す」が DOM と状態に反映され、もう一度押すと戻る', async () => {
    await ovp.click('#eye');
    await waitFor(async () => (await ov(app, 'state')).board.hidden === true, { what: '隠す' });
    await sleep(500);
    const hid = await ovp.evaluate(() => ({ pressed: document.querySelector('#eye').getAttribute('aria-pressed'), op: getComputedStyle(document.querySelector('#board')).opacity }));
    await f.shot(ovp, '05b-step2-hidden');
    await ovp.click('#eye');
    await waitFor(async () => (await ov(app, 'state')).board.hidden === false, { what: '戻す' });
    await sleep(500);
    const shown = await ovp.evaluate(() => getComputedStyle(document.querySelector('#board')).opacity);
    if (hid.pressed !== 'true' || !(Number(hid.op) < 1) || Number(shown) !== 1) throw new Error(`${JSON.stringify(hid)} → ${shown}`);
    return `隠す: aria-pressed=${hid.pressed}・不透明度 ${hid.op} → 戻す: ${shown}`;
  });

  await f.step('Step 2: 閉じるで AI の印とパレットが消え、元に戻すが出る', async () => {
    await ovp.click('#close');
    await waitFor(async () => { const s = await ov(app, 'state'); return s.board.ai.length === 0 && !s.board.palette; }, { what: '消去' });
    await ovp.locator('#undobtn').waitFor({ state: 'visible' });
    const st = await ov(app, 'state');
    return `ai=${st.board.ai.length}・palette=${st.board.palette}・窓 visible=${st.visible}`;
  });

  // ================= Step 3 =================
  const codeFile = join(WORK, 'auth-service.ts');
  writeFileSync(codeFile, Array.from({ length: 96 }, (_, i) => {
    const n = i + 1;
    if (n === 1) return '// 認証サービス（e2e 用の長いコード）';
    if (n === 55) return 'export function verifyToken55(token: string, now = Date.now()): boolean {';
    if (n >= 56 && n <= 61) return `  const part${n} = token.split('.')[${n - 56}] ?? ''; // トークン検証の手順 ${n - 55}`;
    if (n === 62) return '  return part56.length > 0 && now > 0; }';
    return `const filler${n} = ${n}; // 行 ${n}`;
  }).join('\n') + '\n');
  const ids = {};
  let pw;
  await f.step('Step 3: 長いコードを開き、画面外の 55〜62 行に青と金の rect・arrow・comment とステップ 2/4 を描くと、自動スクロールしてステップの札が出る', async () => {
    ids.code = /id: (c\d+)/.exec(await call(app, 'openContent', { file: codeFile }))?.[1];
    pw = await previewPage(app);
    await pw.setViewportSize({ width: 1100, height: 720 });
    const fr0 = await waitFor(async () => frameOf(pw, ids.code), { what: 'コードのタブ' });
    await fr0.waitForLoadState('load');
    await sleep(1500);
    const lineTop = (fr) => fr.evaluate(() => {
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeValue.includes('verifyToken55')) { const r = n.parentElement.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, vh: innerHeight }; }
      return null;
    });
    const first = await lineTop(fr0);
    if (!first || first.top < first.vh) throw new Error(`55 行が初めから見えている ${JSON.stringify(first)}`);
    const msg = await call(app, 'drawContent', ids.code, [
      { shape: 'rect', color: 'blue', line: 55, endLine: 62, label: 'トークン検証' },
      { shape: 'arrow', color: 'yellow', line: 58, x: 0.75, y: 0.5, x2: 0.55, y2: 0.5 },
      { shape: 'comment', color: 'yellow', line: 60, x: 0.7, label: '期限切れをここで弾く' },
    ], { mode: 'replace', step: { current: 2, total: 4, title: 'トークン検証ロジック' }, scroll: true });
    await sleep(2200);
    const fr = frameOf(pw, ids.code);
    const info = await fr.evaluate(() => {
      const step = document.querySelector('.ai-step')?.textContent ?? '';
      const tags = [...document.querySelectorAll('.ai-tag')].map((t) => t.textContent);
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let line = null;
      for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeValue.includes('verifyToken55')) { line = n.parentElement.getBoundingClientRect(); break; }
      const paths = document.querySelectorAll('.ai-ink path').length;
      return { step, tags, line: line && { top: line.top, bottom: line.bottom }, vh: innerHeight, paths };
    });
    await f.shot(pw, '06-step3-code-step');
    if (!/2\s*\/\s*4/.test(info.step) || !info.step.includes('トークン検証ロジック')) throw new Error(`ステップの札: ${info.step}`);
    if (!info.line || info.line.top < 0 || info.line.bottom > info.vh) throw new Error(`55 行が見えない ${JSON.stringify(info.line)}`);
    if (info.paths < 2) throw new Error(`二重線が無い paths=${info.paths}`);
    return `${msg.slice(0, 80)}…・札「${info.step.trim()}」・55 行 ${Math.round(first.top)}px → ${Math.round(info.line.top)}px（窓の高さ ${info.vh}px。自動で送られた）・線 ${info.paths}`;
  });

  await f.step('Step 3: ホイールでスクロールしても、枠は行と一体で動く（ずれない）', async () => {
    const fr = frameOf(pw, ids.code);
    const measure = () => fr.evaluate(() => {
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let line = null;
      for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeValue.includes('verifyToken55')) { line = n.parentElement.getBoundingClientRect(); break; }
      const tag = [...document.querySelectorAll('.ai-tag')].find((t) => t.textContent.includes('トークン検証'))?.getBoundingClientRect();
      const ink = document.querySelector('.ai-ink path')?.getBoundingClientRect();
      return { line: line?.top, tag: tag?.top, ink: ink?.top };
    });
    const a = await measure();
    const box = await pw.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    await pw.mouse.move(box.w / 2, box.h / 2);
    await pw.mouse.wheel(0, -140);
    await sleep(900);
    const b = await measure();
    await f.shot(pw, '06b-step3-code-scrolled');
    const dl = b.line - a.line, dt = b.tag - a.tag, di = b.ink - a.ink;
    if (!(Math.abs(dl) > 20)) throw new Error(`スクロールしていない ${JSON.stringify({ a, b })}`);
    if (Math.abs(dl - dt) > 2 || Math.abs(dl - di) > 2) throw new Error(`ずれた 行 ${dl} 札 ${dt} 線 ${di}`);
    // 戻しておく
    await pw.mouse.wheel(0, 140);
    await sleep(500);
    return `行 ${dl.toFixed(1)}px・札 ${dt.toFixed(1)}px・線 ${di.toFixed(1)}px（一体で動いた）`;
  });

  await f.step('Step 3: 人が何も描いていないとき、peekSend に AI の印は添付されない（層が分かれている）', async () => {
    const req = await call(app, 'peekSend', '質問');
    if (req.attachments?.length) throw new Error(`添付 ${req.attachments}`);
    if (req.text !== '質問') throw new Error(`本文 ${req.text}`);
    return `本文「${req.text}」・添付 0`;
  });

  await f.step('Step 3: listContent に step と focus が出て、mode replace でステップ 3/4 に進められる', async () => {
    const before = (await call(app, 'listContent')).find((w) => w.id === ids.code);
    if (before?.step?.current !== 2 || !before.focus) throw new Error(JSON.stringify(before));
    await call(app, 'drawContent', ids.code, [{ shape: 'rect', color: 'green', line: 70, endLine: 72, label: '戻り値' }], { mode: 'replace', step: { current: 3, total: 4, title: '戻り値の確認' }, scroll: true });
    await sleep(1600);
    const after = (await call(app, 'listContent')).find((w) => w.id === ids.code);
    const pill = await frameOf(pw, ids.code).evaluate(() => document.querySelector('.ai-step')?.textContent ?? '');
    await f.shot(pw, '06c-step3-code-step3');
    if (after?.step?.current !== 3 || !/3\s*\/\s*4/.test(pill)) throw new Error(`${JSON.stringify(after)} / ${pill}`);
    return `前 step 2/4・focus「${before.focus}」→ 後 step ${after.step.current}/${after.step.total}・focus「${after.focus}」・札「${pill.trim()}」`;
  });

  await f.step('Step 3: Markdown に targetText・selector で複数色を描く', async () => {
    ids.md = /id: (c\d+)/.exec(await call(app, 'openContent', { file: join(FIX, 'notes.md') }))?.[1];
    const fr = await waitFor(async () => frameOf(pw, ids.md), { what: 'Markdown のタブ' });
    await fr.waitForLoadState('load');
    await sleep(1500);
    const msg = await call(app, 'drawContent', ids.md, [
      { shape: 'circle', color: 'red', targetText: '4 月', label: '最高' },
      { shape: 'underline', color: 'green', targetText: '6 月は在庫切れ' },
      { shape: 'rect', color: 'purple', selector: 'table', label: '売上の表' },
      { shape: 'comment', color: 'pink', selector: 'h1', x: 0.8, label: '日付を確認' },
      { shape: 'rect', color: 'blue', selector: 'pre', label: 'コード' },
    ], { mode: 'replace' });
    await sleep(1800);
    const n = await frameOf(pw, ids.md).evaluate(() => ({ tags: document.querySelectorAll('.ai-tag').length, groups: new Set([...document.querySelectorAll('.ai-ink g[class]')].map((g) => g.getAttribute('class'))).size }));
    await f.shot(pw, '07-step3-markdown');
    if (n.groups < 4) throw new Error(`${msg} / ${JSON.stringify(n)}`);
    return `${msg.slice(0, 60)}…・色 ${n.groups}・札 ${n.tags}`;
  });

  await f.step('Step 3: HTML ページ（サンドボックスの iframe の中）に複数色を描く', async () => {
    ids.html = /id: (c\d+)/.exec(await call(app, 'openContent', { file: join(FIX, 'lp.html') }))?.[1];
    const fr = await waitFor(async () => frameOf(pw, ids.html), { what: 'HTML のタブ' });
    await fr.waitForLoadState('load');
    await sleep(1800);
    const msg = await call(app, 'drawContent', ids.html, [
      { shape: 'rect', color: 'orange', selector: 'h1', label: '見出し' },
      { shape: 'circle', color: 'blue', selector: '.card', label: '1 枚目' },
      { shape: 'underline', color: 'green', targetText: '声と文字で頼める' },
      { shape: 'comment', color: 'purple', selector: 'p', x: 0.9, label: '言い回しを検討' },
    ], { mode: 'replace' });
    await sleep(2000);
    // 印は HTML のページの中（入れ子の iframe）に描かれる
    const inner = pw.frames().filter((x) => x.parentFrame() === frameOf(pw, ids.html) || x.url().startsWith('http') && x !== frameOf(pw, ids.html));
    let found = 0;
    for (const x of [frameOf(pw, ids.html), ...inner]) found += await x.evaluate(() => document.querySelectorAll('[data-albireo-ai] path, .ai-ink path, [data-ai-layer] path').length).catch(() => 0);
    await f.shot(pw, '08-step3-html');
    if (!/描きました/.test(msg) || found < 2) throw new Error(`${msg} / 線 ${found}`);
    return `${msg.slice(0, 60)}…・線 ${found}`;
  });

  await f.step('Step 3: 画像に 8 色・えんぴつ・白縁の印を描く', async () => {
    ids.img = /id: (c\d+)/.exec(await call(app, 'openContent', { kind: 'explain', title: 'sales.png', image: join(FIX, 'sales.png'), marks: [
      { shape: 'circle', color: 'red', x: 0.6, y: 0.12, w: 0.14, h: 0.2, label: '4 月が最高' },
      { shape: 'rect', color: 'orange', x: 0.08, y: 0.55, w: 0.2, h: 0.3 },
      { shape: 'arrow', color: 'yellow', x: 0.45, y: 0.9, x2: 0.78, y2: 0.62, label: '6 月' },
      { shape: 'underline', color: 'green', x: 0.1, y: 0.95, w: 0.4 },
      { shape: 'pencil', color: 'blue', points: [[0.3, 0.3], [0.35, 0.22], [0.4, 0.3], [0.45, 0.22], [0.5, 0.3]] },
      { shape: 'comment', color: 'purple', x: 0.85, y: 0.08, label: 'メモ' },
      { shape: 'line', color: 'pink', x: 0.05, y: 0.5, x2: 0.95, y2: 0.5 },
      { shape: 'circle', color: 'ink', x: 0.88, y: 0.55, w: 0.08, h: 0.12 },
    ] }))?.[1];
    const fr = await waitFor(async () => frameOf(pw, ids.img), { what: '画像のタブ' });
    await fr.waitForLoadState('load');
    await sleep(2200);
    const s = (await call(app, 'listContent')).find((w) => w.id === ids.img);
    await f.shot(pw, '09-step3-image');
    if (!s) throw new Error('画像の窓が無い');
    return `画像の窓 ${ids.img}・focus「${s.focus ?? ''}」`;
  });

  // ================= Step 4 =================
  await f.step('Step 4: 星の横の道具の「画面に描き込む」で、入力欄が星に畳まれ、オーバーレイがえんぴつのモードで開く', async () => {
    await main.evaluate(() => window.__albireoMain.reveal(true, 'star'));
    await waitFor(async () => main.evaluate(() => { const b = document.querySelector('.co-tools [data-board]'); return !!b && b.getClientRects().length > 0 && getComputedStyle(b).opacity === '1'; }), { what: '道具の描き込むボタン' });
    const tip = await main.evaluate(() => { const b = document.querySelector('.co-tools [data-board]'); return b && { label: b.getAttribute('aria-label'), icon: b.dataset.icon, visible: b.getClientRects().length > 0 }; });
    await f.shot(main, '10a-step4-panel-button');
    if (!tip?.visible) throw new Error(`ボタンが無い ${JSON.stringify(tip)}`);
    await main.click('.co-tools [data-board]');
    await waitFor(async () => (await ov(app, 'state')).board.mode === 'pencil', { what: 'えんぴつのモード' });
    ovp = await overlayPage(app);
    await waitFor(async () => ovp.locator('#pal').isVisible(), { what: 'パレット' });
    const open = await waitFor(async () => main.evaluate(() => !window.__albireoMain.S.open), { what: '入力欄が畳まれる', timeout: 5000 }).catch(() => false);
    if (!open) throw new Error('入力欄が畳まれていない');
    return `ボタン「${tip.label}」（${tip.icon}）→ mode=pencil・入力欄は畳み済み`;
  });

  await f.step('Step 4: オーバーレイ上でドラッグしてえんぴつの線と枠を描き、Esc で下を操作（pass）に戻る', async () => {
    const { w, h } = await ovp.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    // 赤のえんぴつ
    await ovp.click('#colors [data-color="red"]');
    await sleep(300);
    const x = w * 0.3, y = h * 0.45;
    await ovp.mouse.move(x, y);
    await ovp.mouse.down();
    for (let i = 1; i <= 16; i++) await ovp.mouse.move(x + i * w * 0.012, y + Math.sin(i / 2) * h * 0.03);
    await ovp.mouse.up();
    await sleep(600);
    // 青の枠
    await ovp.click('[data-mode="rect"]');
    await ovp.click('#colors [data-color="blue"]');
    await waitFor(async () => { const s = await ov(app, 'state'); return s.board.mode === 'rect' && s.board.color === 'blue'; }, { what: '枠・青' });
    await ovp.mouse.move(w * 0.55, h * 0.35);
    await ovp.mouse.down();
    for (let i = 1; i <= 8; i++) await ovp.mouse.move(w * 0.55 + i * w * 0.02, h * 0.35 + i * h * 0.02);
    await ovp.mouse.up();
    await sleep(900);
    const st = await ov(app, 'state');
    const memo = await ovp.locator('#memo').isVisible();
    await f.shot(ovp, '10-step4-human-draw');
    await ovp.keyboard.press('Escape');
    await waitFor(async () => (await ov(app, 'state')).board.mode === 'pass', { what: 'Esc で pass' });
    const kinds = st.board.human.map((i) => `${i.t}:${i.c}`);
    if (st.board.human.length !== 2 || !kinds.includes('line:red') || !kinds.includes('rect:blue') || !memo) throw new Error(`${kinds}・memo=${memo}`);
    return `人の線 ${kinds.join('・')}・画面メモの札 ${memo} → Esc で pass`;
  });

  await f.step('Step 4: 画面メモ（写しが取れなければ無地の地に焼き込み）が送信に添えられる', async () => {
    const req = await waitFor(async () => { const r = await call(app, 'peekSend', 'この画面のここを見て'); return r.attachments?.some((p) => /screen-\d+\.png$/.test(p)) ? r : undefined; }, { what: '画面メモの添付', timeout: 15_000 });
    copyFileSync(req.attachments.find((p) => /screen-/.test(p)), join(SHOTS, '10b-step4-desktop-memo.png'));
    f.shots.push('10b-step4-desktop-memo.png');
    return `添付 ${req.attachments.length}・本文に「${/画面メモ/.test(req.text) ? '画面メモ' : '?'}」`;
  });

  await f.step('Step 4: 星の横の入力欄から送ると、模擬 AI に画像付きで届き、頼みの行に縮み絵が出て、オーバーレイの人の線が消える', async () => {
    const n0 = received.length;
    replies.push(['[[tone:highlight]]赤い線の所の', 'ボタンが押せない原因は、', '青い枠の設定です。']);
    await main.evaluate(() => window.__albireoMain.reveal(true, 'star'));
    await waitFor(async () => main.evaluate(() => { const i = document.querySelector('.co-comp [data-inp]'); return !!i && i.getClientRects().length > 0; }), { what: '入力欄' });
    await main.fill('.co-comp [data-inp]', 'この画面のここを見て');
    await main.press('.co-comp [data-inp]', 'Enter');
    const got = await waitFor(async () => received.slice(n0).find((r) => r.images > 0), { what: '模擬 AI に画像付きの頼み', timeout: 30_000 });
    await waitFor(async () => main.evaluate(() => { const i = document.querySelector('[data-ratt] img'); return !!i && i.naturalWidth > 0; }), { what: '頼みの行の縮み絵' });
    await waitFor(async () => (await ov(app, 'state')).board.human.length === 0, { what: '人の線が消える' });
    await waitFor(async () => main.evaluate(() => !window.__albireoMain.S.running), { what: '返事の終わり', timeout: 30_000 });
    await sleep(1200);
    await f.shot(main, '11-step4-sent-thumb');
    if (!/画面メモ|Screen memo/.test(got.text)) throw new Error(`本文に画面メモの 1 行が無い: ${got.text}`);
    return `模擬 AI: 画像 ${got.images} 枚・本文「${got.text.replace(/\n+/g, ' / ').slice(0, 80)}」`;
  });
  // ================= 声に合わせた指差し（[[point:N]]） =================
  // 画面を読み上げで動かさない回（E2E は音を出さない）なので、返事の差分ごとにすぐ指し、返事の終わりから少し待って外す（pointer-sync の代わりの道）
  const POINT_REPLY = ['全体は1人一致のときだけ自動実行する安全設計です。', '[[point:1]]前半で一覧をOCRして処方データと照合します。', '[[point:2]]1人に絞れたときだけ自動で実行します。', '[[point:3]][[tone:highlight]]迷うときは誤入力を防ぐため自動で止めます。'];
  const POINT_LABELS = ['患者の照合', '1人なら自動実行', '迷ったら安全停止'];
  const threadHasPoint = () => { const file = join(userData, 'thread.jsonl'); return existsSync(file) && readFileSync(file, 'utf8').includes('[[point:'); };

  await f.step('指差し A: 画面に 3 つの印を描き、[[point:1→2→3]] を 700ms 間隔で流すと、指す印が 1→2→3 と動き、ほかが 0.16 に薄まり、札の無い矢印と星の目線が動き、終わると外れる', async () => {
    await ov(app, 'clear');
    await ov(app, 'annotate', { mode: 'replace', marks: [
      { shape: 'rect', color: 'blue', x: 0.08, y: 0.2, w: 0.24, h: 0.2, label: POINT_LABELS[0] },
      { shape: 'rect', color: 'green', x: 0.4, y: 0.2, w: 0.24, h: 0.2, label: POINT_LABELS[1] },
      { shape: 'rect', color: 'red', x: 0.7, y: 0.5, w: 0.22, h: 0.2, label: POINT_LABELS[2] },
    ] });
    ovp = await overlayPage(app);
    await sleep(1000);
    const tags = await ovp.evaluate(() => document.querySelector('#board svg')?.textContent ?? '');
    for (const [i, l] of POINT_LABELS.entries()) if (!tags.includes(String(i + 1)) || !tags.includes(l)) throw new Error(`番号の札が無い「${l}」: ${tags}`);
    await main.evaluate(() => { window.__looks = []; window.albireo.on('computer:look', (p) => window.__looks.push(p)); });
    replies.push({ chunks: POINT_REPLY, gap: 700 });
    const asked = askAgent(main, 'この画面の流れを説明して');
    const seen = [];
    const views = {};
    const t0 = Date.now();
    while (Date.now() - t0 < 20_000 && seen.at(-1) !== 3) {
      const idx = (await ov(app, 'state')).board.activeIndex ?? null;
      if (idx !== null && idx !== seen.at(-1)) {
        seen.push(idx);
        await sleep(380);
        views[idx] = await ovp.evaluate(() => {
          const gh = document.querySelector('#gh');
          const tag = gh?.querySelector('.tag');
          return {
            active: document.querySelectorAll('#board .mk-active').length,
            dim: [...document.querySelectorAll('#board .mk-dim')].map((g) => g.getAttribute('opacity')),
            bare: gh?.classList.contains('bare') ?? false,
            tagShown: !!tag && getComputedStyle(tag).display !== 'none',
            gh: gh && (() => { const r = gh.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y) }; })(),
          };
        });
        if (idx === 1) await f.shot(ovp, '12-point-desktop-1');
        if (idx === 2) await f.shot(ovp, '13-point-desktop-2');
      }
      await sleep(80);
    }
    const r = await asked;
    if (r.error || r.timeout) throw new Error(`返事: ${r.error ?? 'timeout'}`);
    await settled(main);
    const cap = await capText(main);
    const released = await waitFor(async () => { const s = await ov(app, 'state'); return s.board.activeIndex == null && !s.speechPointing ? s : undefined; }, { what: '指差しが外れる', timeout: 10_000 });
    const looks = await main.evaluate(() => window.__looks);
    if (seen.join(',') !== '1,2,3') throw new Error(`指した順 ${seen.join(',')}`);
    for (const i of [1, 2, 3]) {
      const v = views[i];
      if (v.active !== 1 || v.dim.length !== 2 || v.dim.some((o) => o !== '0.16')) throw new Error(`印 ${i}: ${JSON.stringify(v)}`);
      if (!v.bare || v.tagShown) throw new Error(`矢印に札が出ている ${i}: ${JSON.stringify(v)}`);
    }
    const pos = [1, 2, 3].map((i) => JSON.stringify(views[i].gh));
    if (new Set(pos).size !== 3) throw new Error(`矢印が動いていない ${pos}`);
    const lookPts = looks.filter((p) => p && Number.isFinite(p.x)).map((p) => `${p.x.toFixed?.(2) ?? p.x},${p.y.toFixed?.(2) ?? p.y}`);
    if (new Set(lookPts).size < 3) throw new Error(`星の目線が動かない ${JSON.stringify(looks)}`);
    if (/\[\[point:/i.test(r.text + cap) || threadHasPoint()) throw new Error(`印が漏れた: ${r.text} / ${cap}`);
    await ov(app, 'clear');
    return `指した順 ${seen.join('→')}・薄い印の不透明度 ${views[1].dim.join('/')}・矢印 ${pos.join(' → ')}（札なし）・目線 ${new Set(lookPts).size} か所・外れた後 activeIndex=${released.board.activeIndex ?? null}・字幕「${cap.trim().slice(0, 40)}…」に印なし・thread.jsonl に印なし`;
  });

  const pointCode = join(WORK, 'dispense-flow.ts');
  writeFileSync(pointCode, Array.from({ length: 140 }, (_, i) => {
    const n = i + 1;
    if (n === 3) return 'export function matchPatient3(list: string[]) { // 一覧を OCR して照合';
    if (n === 60) return 'export function autoRun60(hit: string) { // 1 人に絞れたら自動実行';
    if (n === 120) return 'export function safeStop120(reason: string) { // 迷ったら止める';
    return `const step${n} = ${n}; // 行 ${n}`;
  }).join('\n') + '\n');
  await f.step('指差し B: プレビューの長いコードの 3..7・60..68・120..128 行に印を描き、[[point:1→2→3]] を流すと、指し手（.ai-ptr）が動き、ほかが薄まり（.ai-dim）、60 行・120 行へ自動で送られる', async () => {
    ids.point = /id: (c\d+)/.exec(await call(app, 'openContent', { file: pointCode }))?.[1];
    pw = await previewPage(app);
    const fr0 = await waitFor(async () => frameOf(pw, ids.point), { what: '指差し用のコードのタブ' });
    await fr0.waitForLoadState('load');
    await sleep(1500);
    await call(app, 'drawContent', ids.point, [
      { shape: 'rect', color: 'blue', line: 3, endLine: 7, label: POINT_LABELS[0] },
      { shape: 'rect', color: 'green', line: 60, endLine: 68, label: POINT_LABELS[1] },
      { shape: 'rect', color: 'red', line: 120, endLine: 128, label: POINT_LABELS[2] },
    ], { mode: 'replace', scroll: true });
    await sleep(1800);
    const measure = () => frameOf(pw, ids.point).evaluate(() => {
      const lineOf = (key) => {
        const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeValue.includes(key)) { const r = n.parentElement.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom) }; }
        return null;
      };
      const ptr = document.querySelector('.ai-ptr')?.getBoundingClientRect();
      return {
        active: [...document.querySelectorAll('.ai-tag.ai-active')].map((t) => t.textContent),
        dim: document.querySelectorAll('.ai-ink g.ai-dim').length,
        ptr: ptr ? { x: Math.round(ptr.x), y: Math.round(ptr.y) } : null,
        l3: lineOf('matchPatient3'), l60: lineOf('autoRun60'), l120: lineOf('safeStop120'), vh: innerHeight,
      };
    });
    replies.push({ chunks: POINT_REPLY, gap: 1100 });
    const asked = askAgent(main, 'このコードの流れを説明して');
    const views = [];
    const t0 = Date.now();
    while (Date.now() - t0 < 25_000 && views.length < 3) {
      const m = await measure().catch(() => null);
      const label = m?.active?.[0];
      if (label && label !== views.at(-1)?.label) {
        await sleep(750);
        const v = { label, ...(await measure()) };
        views.push(v);
        await f.shot(pw, `${14 + views.length - 1}-point-preview-${views.length}`);
      }
      await sleep(80);
    }
    const r = await asked;
    if (r.error || r.timeout) throw new Error(`返事: ${r.error ?? 'timeout'}`);
    await settled(main);
    const gone = await waitFor(async () => { const m = await measure(); return !m.ptr && m.dim === 0 ? m : undefined; }, { what: '指し手が外れる', timeout: 10_000 });
    const order = views.map((v) => POINT_LABELS.findIndex((l) => v.label.includes(l)) + 1);
    if (order.join(',') !== '1,2,3') throw new Error(`指した順 ${order.join(',')} ${JSON.stringify(views)}`);
    for (const v of views) if (!v.ptr || v.dim < 2) throw new Error(`指し手・薄め ${JSON.stringify(v)}`);
    // 自動で送られるので窓の中の位置は同じになり得る。文書の中の位置（3 行目からの距離）で、指し手が印ごとに動いたかを見る
    const docY = views.map((v) => v.ptr.y - v.l3.top);
    if (!(docY[0] < docY[1] && docY[1] < docY[2])) throw new Error(`指し手が動かない ${docY}`);
    const inView = (l, vh) => l && l.top >= 0 && l.bottom <= vh;
    if (!inView(views[1].l60, views[1].vh)) throw new Error(`60 行が見えない ${JSON.stringify(views[1])}`);
    if (!inView(views[2].l120, views[2].vh)) throw new Error(`120 行が見えない ${JSON.stringify(views[2])}`);
    if (/\[\[point:/i.test(r.text) || threadHasPoint()) throw new Error('印が漏れた');
    return views.map((v, i) => `${i + 1}:「${v.label}」指し手 ${JSON.stringify(v.ptr)}（文書の中 ${docY[i]}px）・薄い印 ${v.dim}・60 行 top ${v.l60?.top}・120 行 top ${v.l120?.top}`).join(' / ') + ` → 終わると指し手なし（薄め ${gone.dim}）`;
  });
} finally {
  writeJson(join(SHOTS, 'flow-ux-improve.json'), { ...f.toJSON(), mock: received.map(({ imageHeads, ...r }) => r) });
  await Promise.race([app?.close().catch(() => {}), sleep(3000)]);
  server.close();
  rmSync(WORK, { recursive: true, force: true });
}
const ng = f.steps.filter((s) => !s.ok).length;
console.log(`\n${ng ? 'NG' : 'OK'}  ${f.steps.length - ng}/${f.steps.length}  写し: ${SHOTS}`);
process.exit(ng ? 1 : 0);
