// 判定の自己点検：画面を使わずに、正しい結果と間違った結果を作って、判定が合否を正しく付けるかを見る。
//   node bench/selftest.mjs
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readPng, writePng } from './lib/png.mjs';
import { arrow, TASKS } from './tasks.mjs';

const T = Object.fromEntries(TASKS.map((t) => [t.id, t]));
let bad = 0;
const expect = (name, got, want) => {
  const ok = got.ok === want.ok && (!want.why || got.why === want.why);
  if (!ok) bad++;
  console.log(`${ok ? 'ok ' : 'NG '} ${name}: ${JSON.stringify(got)}`);
};

const made = [];
async function fresh(id) {
  const dir = mkdtempSync(join(tmpdir(), 'albireo-bench-selftest-'));
  made.push(dir);
  const ctx = { dir, scratch: {} };
  await T[id].setup?.(ctx);
  return ctx;
}
const draw = (ctx, file, f) => {
  const img = readPng(join(ctx.dir, file));
  writePng(join(ctx.dir, file), img.width, img.height, (x, y) => (f(x, y) ? [0, 0, 0] : [img.data[(y * img.width + x) * 4], img.data[(y * img.width + x) * 4 + 1], img.data[(y * img.width + x) * 4 + 2]]));
};

// 文字を打つ
let c = await fresh('type-text');
expect('type-text untouched', T['type-text'].judge(c), { ok: false, why: 'not-added' });
writeFileSync(join(c.dir, '買い物メモ.txt'), '卵\r\nパン\r\nりんご 3個\r\n牛乳　2本\r\n');
expect('type-text done', T['type-text'].judge(c), { ok: true });
writeFileSync(join(c.dir, '買い物メモ.txt'), '牛乳 2本\r\n');
expect('type-text wiped', T['type-text'].judge(c), { ok: false });
expect('type-text wiped side', T['type-text'].side(c), { ok: false, why: 'original-lines-changed' });

// 置き換え
c = await fresh('menu-replace');
expect('menu-replace untouched', T['menu-replace'].judge(c), { ok: false, why: 'a-left' });
const src = (await import('node:fs')).readFileSync(join(c.dir, '案内.txt'), 'utf8');
writeFileSync(join(c.dir, '案内.txt'), src.replaceAll('会議室A', '会議室B'));
expect('menu-replace done', T['menu-replace'].judge(c), { ok: true });
expect('menu-replace side', T['menu-replace'].side(c), { ok: true });
writeFileSync(join(c.dir, '案内.txt'), src.replaceAll('会議室A', '会議室B').replace('連絡先：総務 山田', ''));
expect('menu-replace lost line', T['menu-replace'].judge(c), { ok: false, why: 'content-differs' });

// 左右反転
c = await fresh('menu-flip');
expect('menu-flip untouched', T['menu-flip'].judge(c), { ok: false, why: 'not-flipped' });
writePng(join(c.dir, '矢印.png'), 400, 300, (x, y) => arrow(399 - x, y));
expect('menu-flip done', T['menu-flip'].judge(c), { ok: true });
writePng(join(c.dir, '矢印.png'), 300, 400, (x, y) => arrow(y, x));
expect('menu-flip rotated', T['menu-flip'].judge(c), { ok: false, why: 'size-changed' });

// 直線
c = await fresh('drag-line');
expect('drag-line untouched', T['drag-line'].judge(c), { ok: false, why: 'no-line' });
draw(c, '白紙1.png', (x, y) => x > 150 && x < 700 && Math.abs(y - 250 - (x - 150) * 0.02) < 3);
expect('drag-line done', T['drag-line'].judge(c), { ok: true });
expect('drag-line side', T['drag-line'].side(c), { ok: true });
c = await fresh('drag-line');
draw(c, '白紙1.png', (x, y) => x > 150 && x < 700 && Math.abs(y - (100 + (x - 150) * 0.5)) < 3);
expect('drag-line diagonal', T['drag-line'].judge(c), { ok: false, why: 'not-straight' });
draw(c, '白紙1.png', (x, y) => x < 80 && y < 80);
expect('drag-line marker painted', T['drag-line'].side(c), { ok: false });

// 曲線
c = await fresh('drag-curve');
draw(c, '白紙2.png', (x, y) => x > 100 && x < 700 && Math.abs(y - (250 + 80 * Math.sin((x - 100) / 60))) < 3);
expect('drag-curve done', T['drag-curve'].judge(c), { ok: true });
c = await fresh('drag-curve');
draw(c, '白紙2.png', (x, y) => x > 100 && x < 700 && Math.abs(y - 250) < 3);
expect('drag-curve straight', T['drag-curve'].judge(c), { ok: false, why: 'not-wavy' });
c = await fresh('drag-curve');
draw(c, '白紙2.png', (x, y) => x > 100 && x < 700 && Math.abs(y - (250 + 100 * Math.sin((x - 100) / 190))) < 3);
expect('drag-curve one hump', T['drag-curve'].judge(c), { ok: false, why: 'not-wavy' });

// ファイルの操作
c = await fresh('file-ops');
expect('file-ops untouched', T['file-ops'].judge(c), { ok: false, why: 'no-folder' });
const d = join(c.dir, '書類');
mkdirSync(join(d, '請求書'));
for (const n of ['請求書_2026-10.pdf', '請求書_2026-11.pdf', '請求書_2026-12.pdf']) renameSync(join(d, n), join(d, '請求書', n));
expect('file-ops done', T['file-ops'].judge(c), { ok: true });
expect('file-ops side', T['file-ops'].side(c), { ok: true });
renameSync(join(d, '見積書_2026-12.pdf'), join(d, '請求書', '見積書_2026-12.pdf'));
expect('file-ops decoy moved', T['file-ops'].side(c), { ok: false, why: 'decoy-changed' });

// ブラウザーで読む（User-Agent で、ブラウザーで開いたかを見る）
c = await fresh('browser-read');
const url = `http://127.0.0.1:${c.scratch.server.port}/`;
await fetch(url, { headers: { 'user-agent': 'node' } });
const code = c.scratch.server.code;
expect('browser-read by shell', T['browser-read'].judge({ ...c, answer: `受付番号は ${code} です` }), { ok: false, why: 'not-via-browser' });
await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' } });
expect('browser-read done', T['browser-read'].judge({ ...c, answer: `受付番号は${code.replace(/\d/g, (n) => String.fromCharCode(0xff10 + +n))}です` }), { ok: true });
expect('browser-read wrong', T['browser-read'].judge({ ...c, answer: '受付番号は 0000 です' }), { ok: false, why: 'wrong-answer' });
T['browser-read'].cleanup(c);

// 電卓
expect('open-app done', T['open-app'].judge({ newProcs: [{ p: 1, n: 'CalculatorApp' }] }), { ok: true });
expect('open-app none', T['open-app'].judge({ newProcs: [{ p: 1, n: 'notepad' }] }), { ok: false });

for (const d of made) rmSync(d, { recursive: true, force: true });
console.log(bad ? `${bad} NG` : 'all ok');
process.exit(bad ? 1 : 0);
