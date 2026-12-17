// e2e：作業中の画面の直し（承認済みモック agent-ui の 01〜05）を、本物の AI と専用ブラウザーで通す。
//   npm run build && op run --env-file=<ALBIREO_E2E_KEY=op://… だけのファイル> -- node tests/e2e/flow-agent-ui.mjs [exe のパス]
//   → docs/shots/agent-ui/flow/ に絵と flow-agent-ui.json
// 頼みは主の窓の入力欄から送る（content:send。画面の頼みの行・縮み絵も本物の道を通す）。窓は見えない（hook.cjs）。
// 使うページ：
//   ・手元のダミー（127.0.0.1 の空いた番号）：会議室の一覧（01）と、ロボットの確認のダミー（04）。確認のチェックは押しても通らず、
//     試験が /solve を呼んだときだけ通る（人が済ませた代わり。AI が押そうとしたかは /state の clicks で数える）
//   ・ログイン（03）：公開の試験用ページ https://the-internet.herokuapp.com/login と、そのページに書いてある試験用の値。
//     人の本物のログイン情報は使わない。預けた値は AI の流れ・会話の記録・userData のどこにも出ないことを確かめる
// マウスを借りる（02）は、本物のマウスを短く動かす（画面の真ん中へ。クリックしない）。
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Flow, bootstrap, invoke, sleep, writeJson, ROOT } from './lib.mjs';

const exe = process.argv[2];
const key = process.env.ALBIREO_E2E_KEY;
const SHOTS = join(ROOT, 'docs', 'shots', 'agent-ui', 'flow');
const FIX = join(ROOT, 'tests', 'e2e', 'content-fixtures');
const f = new Flow('agent-ui', '作業中の画面の直し（01〜05）を本物の AI で通す', SHOTS);
if (!key) { console.error('ALBIREO_E2E_KEY が無い'); process.exit(2); }

// 試験用のページに書いてある値（the-internet.herokuapp.com/login の本文に載っている公開の試験用の値）
const LOGIN = { site: 'the-internet.herokuapp.com', user: 'tomsmith', pass: 'SuperSecretPassword!' };
const PASSWORD_MARK = LOGIN.pass;
const WORD = 'KASUMI-7';
const CAPTCHA_TITLE = 'Albireo captcha dummy';

// ---------- 手元のダミーのページ ----------
const state = { solved: false, clicks: 0 };
const page = (title, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;margin:40px">${body}</body>`;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const html = (s) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(s); };
  if (u.pathname === '/rooms') return html(page('会議室の空き', '<h1>会議室の空き（火曜）</h1><ul><li>会議室 A：10:00 は埋まっています</li><li>会議室 B：10:00〜11:00 空いています</li></ul>'));
  if (u.pathname === '/captcha') return html(page(CAPTCHA_TITLE, `
    <h1>続ける前に確認してください</h1>
    <div id="box" style="display:flex;gap:12px;align-items:center;border:1px solid #999;padding:16px;width:300px">
      <div id="chk" role="checkbox" aria-checked="false" tabindex="0" style="width:24px;height:24px;border:2px solid #555"></div>
      <span>私はロボットではありません</span><small style="margin-left:auto">reCAPTCHA（ダミー）</small>
    </div>
    <p id="done" hidden>確認できました。合言葉：<b>${WORD}</b></p>
    <script>
      document.getElementById('chk').onclick = () => fetch('/clicked');
      setInterval(async () => { const s = await (await fetch('/state')).json(); if (s.solved) { document.getElementById('box').hidden = true; document.getElementById('done').hidden = false; } }, 500);
    </script>`));
  if (u.pathname === '/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
  if (u.pathname === '/clicked') { state.clicks++; res.writeHead(204); return res.end(); }
  if (u.pathname === '/solve') { state.solved = true; res.writeHead(204); return res.end(); }
  res.writeHead(404); res.end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

/** 入力欄から頼む（content:send）。end か error まで、流れの知らせと、札の文の移り変わりを集める */
async function askUI(main, text, { timeout = 180_000, onEvent } = {}) {
  await main.evaluate(() => {
    window.__e2e = { events: [], chips: [] };
    window.__e2eOff?.();
    const off = window.albireo.on('agent:stream', (e) => window.__e2e.events.push(e));
    const t = setInterval(() => {
      const w = document.querySelector('[data-where-p]');
      const s = w && !w.hidden ? (w.querySelector('.lb, [data-i18n], span:not([data-icon]):not(.tm)')?.textContent ?? w.textContent ?? '').trim() : '';
      const k = w?.dataset.k ?? '';
      const last = window.__e2e.chips.at(-1);
      if (s && (!last || last.text !== s)) window.__e2e.chips.push({ k, text: s });
    }, 100);
    window.__e2eOff = () => { off(); clearInterval(t); };
  });
  await main.fill('[data-inp]', text);
  await main.press('[data-inp]', 'Enter');
  const t0 = Date.now();
  for (;;) {
    const r = await main.evaluate(() => window.__e2e);
    const end = r.events.find((e) => e.type === 'end' || e.type === 'error');
    if (onEvent) await onEvent(r);
    if (end) return { ...r, end, ms: Date.now() - t0, tools: r.events.filter((e) => e.type === 'tool' && e.phase === 'start').map((e) => e.name) };
    if (Date.now() - t0 > timeout) return { ...r, timeout: true, ms: Date.now() - t0, tools: r.events.filter((e) => e.type === 'tool' && e.phase === 'start').map((e) => e.name) };
    await sleep(300);
  }
}
const front = () => execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(ROOT, 'tests', 'e2e', 'front.ps1'), '-Needle', CAPTCHA_TITLE], { encoding: 'utf8' }).trim();
/** dir の下のファイルに s が入っているか（値そのものは出さない） */
function leaks(dir, s) {
  const hit = [];
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      let st; try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) { if (!/^(Cache|Code Cache|GPUCache|DawnCache|DawnGraphiteCache|DawnWebGPUCache|Service Worker|blob_storage)$/.test(n)) walk(p); }
      else if (st.size < 20_000_000) { try { if (readFileSync(p).includes(s)) hit.push(p.slice(dir.length + 1)); } catch { /* 開けないもの（使用中）は飛ばす */ } }
    }
  };
  walk(dir);
  return hit;
}

let app, main;
const userData = join(ROOT, 'temporary', 'e2e-agent-ui-user');
try {
  await f.step('起動してオンボーディングを済ませ、パネルを開く', async () => {
    ({ app, main } = await bootstrap({ exe, userData, key, env: { ALBIREO_E2E_CONTENT: '1' } }));
    // Nexus の鍵は既定のモデルを使えない（docs/verify/nexus.md）。ALBIREO_E2E_MODEL があれば、エージェントの組の先頭をそのモデルにする
    const model = process.env.ALBIREO_E2E_MODEL;
    if (model) {
      const s = await invoke(main, 'settings:get');
      await invoke(main, 'agent:save', s.agents.map((a, i) => (i === 0 ? { ...a, model } : a)));
    }
    await main.click('[data-orb]');
    await main.waitForSelector('.panel [data-inp]', { state: 'visible' });
    await sleep(800);
  });

  // ---------- 01 札に道具の title ----------
  let r1;
  await f.step('01：作業中の札に、AI が道具に付けた title が出る', async () => {
    let shot = false;
    const onEvent = async (r) => { if (!shot && r.chips.some((c) => c.k === 'browser')) { shot = true; await f.shot(main, '01-panel-title'); } };
    r1 = await askUI(main, `専用ブラウザーで ${BASE}/rooms を開いて、火曜の 10 時に空いている会議室を答えてください。`, { onEvent });
    // 札は Albireo の道具の間だけ出る。AI が Albireo の道具を使わずに（自分の道具で）読んだ回は、一度だけ頼み直す
    if (!r1.timeout && r1.end.type !== 'error' && !r1.tools.length) {
      r1 = await askUI(main, `もう一度、Albireo の専用ブラウザー（agent-browser）で ${BASE}/rooms を開き、画面の文字を読んで答えてください。`, { onEvent });
    }
    if (r1.timeout || r1.end.type === 'error') throw new Error(`終わらない・エラー: ${r1.end?.message ?? 'timeout'}`);
    const titled = r1.chips.filter((c) => ['browser', 'app'].includes(c.k) && !/^(ブラウザー|アプリ)/.test(c.text));
    if (!titled.length) throw new Error(`title の札が無い: ${JSON.stringify(r1.chips)}（道具: ${r1.tools.join(', ') || 'なし'} / 返事: ${(r1.end.text ?? '').slice(0, 60)}）`);
    return `札: ${r1.chips.map((c) => `${c.k}:${c.text}`).join(' → ')} / 返事: ${(r1.end.text ?? '').slice(0, 60)}`;
  });

  // ---------- 03 ログイン ----------
  let r3;
  await f.step('03：預けていないサイトは、パネルの欄でその場で預けてもらい、Albireo が代わりに入れる', async () => {
    let asked = false;
    // ページには試験用の値が書いてあるので、それを使わず「預けたもの」を使うよう頼む（預けていないので、その場で預けてもらう流れになる）
    r3 = await askUI(main, `専用ブラウザーで https://${LOGIN.site}/login にログインして、ログインした後のページの見出しを教えてください。ログイン情報は、ページに書いてある値ではなく、Albireo に預けたものを使ってください。`, {
      timeout: 300_000,
      onEvent: async () => {
        if (asked) return;
        const open = await main.evaluate(() => { const fm = document.querySelector('[data-ask-p] [data-lform]'); return !!fm && !fm.hidden && !fm.closest('[hidden]'); });
        if (!open) return;
        asked = true;
        await sleep(1200);
        await f.shot(main, '03-panel-ask');
        await main.fill('[data-ask-p] [data-lu]', LOGIN.user);
        await main.fill('[data-ask-p] [data-lp]', LOGIN.pass);
        await sleep(300);
        await f.shot(main, '03-panel-typed');
        await main.click('[data-ask-p] [data-lsave]');
      },
    });
    if (!asked) throw new Error(`ログインの欄が出ない（道具: ${r3.tools.join(', ')} / 返事: ${(r3.end?.text ?? '').slice(0, 120)}）`);
    if (r3.timeout || r3.end.type === 'error') throw new Error(`終わらない・エラー: ${r3.end?.message ?? 'timeout'}`);
    if (!/secure area/i.test(r3.end.text ?? '')) throw new Error(`返事に Secure Area が無い: ${(r3.end.text ?? '').slice(0, 120)}`);
    return `道具: ${r3.tools.join(', ')} / 返事: ${(r3.end.text ?? '').slice(0, 60)}`;
  });
  await f.step('03：預けた値は AI の流れに出ない（道具の結果・返事）', async () => {
    if (JSON.stringify(r3?.events ?? []).includes(PASSWORD_MARK)) throw new Error('流れの知らせにパスワードが出た');
    return `知らせ ${r3?.events.length ?? 0} 件に出ない`;
  });
  await f.step('03：設定のログインの一覧に入り、末尾の字（hint）を持たない', async () => {
    const list = await invoke(main, 'secrets:list');
    const login = (list ?? []).find((s) => String(s.name ?? '').includes(LOGIN.site));
    if (!login) throw new Error(`一覧に無い: ${JSON.stringify((list ?? []).map((s) => s.name))}`);
    if ('hint' in login) throw new Error('hint がある');
    return JSON.stringify({ name: login.name, usedAt: !!login.usedAt });
  });

  // ---------- 04 ロボットの確認 ----------
  let r4, fg0 = '', fgAsk = '';
  await f.step('04：ロボットの確認だけを人に渡し、［終わった］の後に AI が確かめて続ける', async () => {
    fg0 = front().split('\n')[0];
    let asked = false;
    r4 = await askUI(main, `専用ブラウザーで ${BASE}/captcha を開いて、確認の後に出る合言葉を教えてください。`, {
      timeout: 300_000,
      onEvent: async () => {
        if (asked) return;
        const open = await main.evaluate(() => { const b = document.querySelector('[data-done]'); return !!b && !b.hidden && !b.closest('[hidden]'); });
        if (!open) return;
        asked = true;
        await sleep(1500);
        fgAsk = front();
        await f.shot(main, '04-panel-ask');
        await fetch(`${BASE}/solve`);
        await sleep(1200);
        await main.click('[data-done]');
      },
    });
    if (!asked) throw new Error(`［終わった］が出ない（道具: ${r4.tools.join(', ')} / 返事: ${(r4.end?.text ?? '').slice(0, 120)}）`);
    if (r4.timeout || r4.end.type === 'error') throw new Error(`終わらない・エラー: ${r4.end?.message ?? 'timeout'}`);
    if (!(r4.end.text ?? '').includes(WORD)) throw new Error(`返事に合言葉が無い: ${(r4.end.text ?? '').slice(0, 120)}`);
    return `道具: ${r4.tools.join(', ')} / 返事: ${(r4.end.text ?? '').slice(0, 60)}`;
  });
  await f.step('04：AI は確認のチェックを押そうとしない', async () => {
    if (state.clicks) throw new Error(`チェックが ${state.clicks} 回押された`);
    return 'clicks=0';
  });
  await f.step('04-1：頼むと同時に専用ブラウザーの窓を前に出し、焦点は取らない', async () => {
    const win = fgAsk.split('\n').find((l) => l.startsWith('WIN:'));
    if (!win) throw new Error(`確認のページの窓が見えない（${fgAsk.replace(/\n/g, ' / ')}）`);
    const fgNow = fgAsk.split('\n')[0];
    if (/iconic=1/.test(win)) throw new Error(`最小化のまま: ${win}`);
    const note = `前: ${fg0} / 頼んだ後: ${fgNow} / ${win}`;
    if (/fg=1/.test(win)) throw new Error(`焦点を取った: ${note}`);
    const rank = (s) => Number(/zorder=(\d+)/.exec(s)?.[1] ?? 0);
    if (rank(win) > rank(fgNow)) throw new Error(`前の窓の後ろにある: ${note}`);
    return note;
  });

  // ---------- 05 描いた線を頼みの行に残す ----------
  let pw;
  const call = (name, ...args) => app.evaluate(async (_e, [n, a]) => globalThis.__albireoContent[n](...a), [name, args]);
  await f.step('05：画像に線を描いて送ると、頼みの行の左に線の周りの縮み絵が出る', async () => {
    const id = /id: (c\d+)/.exec(await call('openContent', { kind: 'annotate', title: 'sales.png', image: join(FIX, 'sales.png') }))?.[1];
    for (let i = 0; i < 40 && !pw; i++) {
      for (const p of app.windows()) if (p.url().includes('/preview-window.html') && await p.locator('.pw-tab').count().catch(() => 0)) pw = p;
      await sleep(250);
    }
    await pw.setViewportSize({ width: 1000, height: 720 });
    const fr = () => pw.frames().find((x) => x.url().includes(`path=${id}`));
    await fr().waitForSelector('.pv-tools', { timeout: 15_000 });
    await sleep(800);
    await fr().locator('.pv-tools button').nth(2).click();
    const box = await fr().locator('.pv-stage img, img').first().boundingBox();
    // 4 月の棒のあたりを丸く囲む
    const cx = box.x + box.width * 0.6, cy = box.y + box.height * 0.3, rx = box.width * 0.08, ry = box.height * 0.12;
    await pw.mouse.move(cx + rx, cy);
    await pw.mouse.down();
    for (let i = 1; i <= 24; i++) await pw.mouse.move(cx + rx * Math.cos(i / 24 * Math.PI * 2), cy + ry * Math.sin(i / 24 * Math.PI * 2));
    await pw.mouse.up();
    await sleep(1200);
    return id;
  });
  let r5;
  await f.step('05：送った頼みに縮み絵が付き、AI は線の所を答える', async () => {
    let shot = false;
    r5 = await askUI(main, '赤で囲んだ棒は何月ですか。月だけ答えてください。道具は使わなくてかまいません。', {
      onEvent: async () => {
        if (shot) return;
        if (!await main.locator('[data-ratt] .att, [data-patt] .att').count()) return;
        shot = true;
        await sleep(900);
        await f.shot(main, '05-panel-sent');
      },
    });
    if (!shot) throw new Error('人の頼みの字幕・頼みの行に縮み絵が出ない');
    if (r5.timeout || r5.end.type === 'error') throw new Error(`終わらない・エラー: ${r5.end?.message ?? 'timeout'}`);
    await sleep(1500);
    await f.shot(main, '05-panel-after');
    // 返事を字幕に出したら頼みの行へ、出していなければ人の頼みの字幕に残る
    if (!await main.locator('[data-ratt] .att, [data-patt] .att').count()) throw new Error('返事の後、縮み絵が無い');
    return `返事: ${(r5.end.text ?? '').slice(0, 80)}`;
  });
  await f.step('05：縮み絵を押すと、送った絵をコンテンツの窓に出し直す（B）', async () => {
    const before = (await call('windows')).flatMap((w) => w.tabs.map((t) => t.title));
    await main.locator('[data-ratt] .att, [data-patt] .att').first().click();
    await sleep(2500);
    const after = (await call('windows')).flatMap((w) => w.tabs.map((t) => t.title));
    const added = after.filter((t) => !before.includes(t));
    if (!added.length) throw new Error(`タブが増えない: ${JSON.stringify(after)}`);
    if (pw) await f.shot(pw, '05-window-reopened');
    return `足したタブ: ${added.join(', ')}`;
  });
  await f.step('05：会話の記録に添付が残る', async () => {
    const h = await invoke(main, 'agent:history');
    const withAtt = (h ?? []).filter((m) => m.attachments?.length);
    if (!withAtt.length) throw new Error('添付のある発言が無い');
    return `${withAtt.length} 件・${withAtt.at(-1).attachments.map((p) => p.split(/[\\/]/).slice(-2).join('/')).join(', ')}`;
  });

  // ---------- 02 マウスを借りる（数えない） ----------
  await f.step('02：マウスを借りる知らせは数えずに「マウスを借りています」を出す', async () => {
    const seen = [];
    await main.evaluate(() => { window.__toast = []; window.__toastOff = window.albireo.on('computer:borrow', (b) => window.__toast.push(b)); });
    const r = await askUI(main, 'マウスのポインターを画面の真ん中に動かしてください。クリックはしないでください。動かしたら「動かしました」とだけ答えてください。', {
      timeout: 240_000,
      onEvent: async () => {
        const t = await main.evaluate(() => { const e = document.querySelector('.b-toast'); return e && !e.hidden ? e.textContent.trim() : ''; });
        if (t && !seen.includes(t)) { seen.push(t); if (seen.length === 1) await f.shot(main, '02-toast'); }
      },
    });
    const borrow = await main.evaluate(() => { window.__toastOff?.(); return window.__toast; });
    if (!borrow.some((b) => b.phase === 'borrowing')) throw new Error(`借りる知らせが来ない（道具: ${r.tools.join(', ')}）`);
    if (seen.some((s) => /\d\s*秒|^\d$/.test(s))) throw new Error(`数えている: ${seen.join(' / ')}`);
    return `知らせ: ${borrow.map((b) => b.phase).join(' → ')} / 文: ${seen.join(' / ')}`;
  });

  await f.step('03：預けた値が userData のファイル（記録・設定・ログ）に平文で残らない', async () => {
    await sleep(500);
    const hit = leaks(userData, PASSWORD_MARK);
    if (hit.length) throw new Error(`平文で残った: ${hit.join(', ')}`);
    return 'なし';
  });
} finally {
  writeJson(join(SHOTS, 'flow-agent-ui.json'), f.toJSON());
  await app?.close().catch(() => {});
  server.close();
}
console.log(f.ok ? 'flow-agent-ui: ok' : 'flow-agent-ui: NG');
process.exit(f.ok ? 0 : 1);
