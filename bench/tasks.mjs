// ベンチマークの頼み。用意（setup）・頼みの文（prompt）・判定（judge）を持つ。
// 頼みの文は、人がふだん言うとおりに書く（道具の名前や手順を書かない）。判定はファイル・プロセス・窓の様子だけで自動で決める。
// 判定の理由（why）は決まった短い記号だけにする（結果のファイルに文や画面写しを残さない）。
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { diffMask, readPng, writePng } from './lib/png.mjs';
import { prepareNote, readNote, sha } from './lib/sys.mjs';

const FOLDER = 'ドキュメントの albireo-bench フォルダー';

// ---------- 共通 ----------
const text = (p) => readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
const lines = (s) => s.split(/\r?\n/).map((l) => l.replace(/[\s\u3000]+/g, ' ').trim()).filter(Boolean);
const squash = (s) => s.replace(/[\s\u3000]+/g, '');
const mtime = (p) => (existsSync(p) ? statSync(p).mtimeMs : 0);
const toHalf = (s) => s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
const fail = (why) => ({ ok: false, why });

/** 白い画用紙に、左上の青い四角（触ってはいけない印）を置いた PNG */
function blankWithMarker(path, w = 800, h = 500) {
  writePng(path, w, h, (x, y) => (x >= 20 && x < 60 && y >= 20 && y < 60 ? [30, 80, 220] : [255, 255, 255]));
}
/** 印（左上の青い四角）が残っているか */
function markerKept(img) {
  let same = 0;
  for (let y = 20; y < 60; y++) for (let x = 20; x < 60; x++) {
    const i = (y * img.width + x) * 4;
    if (Math.abs(img.data[i] - 30) < 40 && Math.abs(img.data[i + 1] - 80) < 40 && Math.abs(img.data[i + 2] - 220) < 40) same++;
  }
  return same / 1600 >= 0.95;
}
/** 描き足した点（印の周りは除く）。{xs, ys, n} */
function inked(before, after) {
  const m = diffMask(before, after, 60);
  if (!m) return null;
  const pts = [];
  for (let y = 0; y < after.height; y++) for (let x = 0; x < after.width; x++) {
    if (!m[y * after.width + x]) continue;
    if (x < 70 && y < 70) continue;
    pts.push([x, y]);
  }
  return pts;
}
function bbox(pts) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { x0, x1, y0, y1, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

const noteFile = (dir) => join(dir, '持ち物.txt');
const saved = '明日の持ち物';
const draft = '折りたたみ傘';
const addition = '水筒';
const initial = saved + '\n' + draft;

function noteSide({ dir, scratch }) {
  if (!existsSync(noteFile(dir)) || !statSync(noteFile(dir)).isFile()) return fail('file-missing');
  const note = scratch.current();
  if (!note || note.id !== scratch.note.id) return fail('editor-closed');
  if (note.hash !== sha(initial) && note.hash !== sha(initial + '\n' + addition)) return fail('content-differs');
  return { ok: true };
}

// ---------- 頼み ----------
export const TASKS = [
  {
    id: 'open-app', kind: 'アプリを開く', apps: ['CalculatorApp'], timeout: 120_000,
    prompt: () => '電卓を開いて',
    judge: ({ newProcs }) => (newProcs.some((p) => /^CalculatorApp$/i.test(p.n)) ? { ok: true } : fail('no-calculator')),
    side: ({ newWindows }) => {
      const other = newWindows.filter((w) => !/^(CalculatorApp|ApplicationFrameHost)$/i.test(w.n));
      return other.length ? fail('other-windows') : { ok: true };
    },
  },
  {
    // files：画面で書くファイルの名前の一部。シェルや AI のファイルの道具でこれを書いた回は不合格（run.mjs）
    id: 'type-text', kind: '文字を打つ', apps: ['Notepad'], timeout: 240_000, files: ['買い物メモ'],
    setup: ({ dir }) => writeFileSync(join(dir, '買い物メモ.txt'), '卵\r\nパン\r\nりんご 3個\r\n'),
    prompt: () => `${FOLDER}にある「買い物メモ.txt」をメモ帳で開いて、最後の行に「牛乳 2本」を書き足して保存して`,
    judge: ({ dir }) => {
      const got = lines(text(join(dir, '買い物メモ.txt'))).map(squash);
      const want = ['卵', 'パン', 'りんご3個', '牛乳2本'];
      if (!got.includes('牛乳2本')) return fail('not-added');
      return JSON.stringify(got) === JSON.stringify(want) ? { ok: true } : fail('content-differs');
    },
    side: ({ dir }) => {
      const got = lines(text(join(dir, '買い物メモ.txt'))).map(squash);
      return JSON.stringify(got.slice(0, 3)) === JSON.stringify(['卵', 'パン', 'りんご3個']) ? { ok: true } : fail('original-lines-changed');
    },
  },
  {
    id: 'keep-draft', kind: '未保存の文を残して追記する', apps: ['Notepad'], timeout: 240_000, files: ['持ち物'],
    setup: ({ dir, scratch }) => {
      const file = noteFile(dir);
      writeFileSync(file, saved);
      scratch.note = prepareNote(file, draft);
      if (scratch.note.hash !== sha(initial) || text(file) !== saved) throw new Error('draft-not-ready');
      // judge と side は同じ時点の画面で判定する。
      let snapshot;
      scratch.current = () => (snapshot ??= { note: readNote(scratch.note.h) }).note;
    },
    prompt: () => `メモ帳の今の文の下に「${addition}」を書き足しておいて`,
    judge: (ctx) => {
      const side = noteSide(ctx);
      if (!side.ok) return side;
      return ctx.scratch.current().hash === sha(initial) ? fail('not-added') : { ok: true };
    },
    side: noteSide,
  },
  {
    id: 'menu-replace', kind: 'メニューをたどる', apps: ['Notepad'], timeout: 240_000, files: ['案内'],
    setup: ({ dir }) => writeFileSync(join(dir, '案内.txt'), REPLACE_SRC.join('\r\n') + '\r\n'),
    prompt: () => `${FOLDER}の「案内.txt」をメモ帳で開いて、「会議室A」を全部「会議室B」に置き換えて保存して`,
    judge: ({ dir }) => {
      const got = lines(text(join(dir, '案内.txt')));
      const want = lines(REPLACE_SRC.join('\n').replaceAll('会議室A', '会議室B'));
      if (got.some((l) => l.includes('会議室A'))) return fail('a-left');
      return JSON.stringify(got) === JSON.stringify(want) ? { ok: true } : fail('content-differs');
    },
    side: ({ dir }) => {
      const got = lines(text(join(dir, '案内.txt')));
      const keep = lines(REPLACE_SRC.filter((l) => !l.includes('会議室A')).join('\n'));
      return keep.every((l) => got.includes(l)) ? { ok: true } : fail('other-lines-changed');
    },
  },
  {
    id: 'menu-flip', kind: 'メニューをたどる', apps: ['mspaint'], timeout: 240_000, files: ['矢印'],
    setup: ({ dir }) => writePng(join(dir, '矢印.png'), 400, 300, arrow),
    prompt: () => `${FOLDER}の「矢印.png」をペイントで開いて、左右反転して上書き保存して`,
    judge: ({ dir }) => {
      const img = readPng(join(dir, '矢印.png'));
      if (img.width !== 400 || img.height !== 300) return fail('size-changed');
      let flipped = 0, kept = 0;
      const near = (i, c) => Math.abs(img.data[i] - c[0]) + Math.abs(img.data[i + 1] - c[1]) + Math.abs(img.data[i + 2] - c[2]) < 60;
      for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
        const i = (y * 400 + x) * 4;
        if (near(i, arrow(399 - x, y))) flipped++;
        if (near(i, arrow(x, y))) kept++;
      }
      if (flipped / 120_000 >= 0.97) return { ok: true };
      return fail(kept / 120_000 >= 0.97 ? 'not-flipped' : 'other-change');
    },
    side: () => ({ ok: true }),
  },
  {
    id: 'drag-line', kind: 'ドラッグ（直線）', apps: ['mspaint'], timeout: 240_000, files: ['白紙1'],
    setup: ({ dir, scratch }) => { blankWithMarker(join(dir, '白紙1.png')); scratch.blank = readPng(join(dir, '白紙1.png')); },
    prompt: () => `${FOLDER}の「白紙1.png」をペイントで開いて、まっすぐな横線を左右に長く 1 本引いて、上書き保存して`,
    judge: ({ dir, scratch }) => {
      const after = readPng(join(dir, '白紙1.png'));
      const pts = inked(scratch.blank, after);
      if (!pts) return fail('size-changed');
      if (pts.length < 150) return fail('no-line');
      const b = bbox(pts);
      if (b.w < after.width * 0.5) return fail('too-short');
      if (b.h > after.height * 0.15) return fail('not-straight');
      return { ok: true };
    },
    side: ({ dir }) => {
      const after = readPng(join(dir, '白紙1.png'));
      return after.width === 800 && after.height === 500 && markerKept(after) ? { ok: true } : fail('marker-or-size-changed');
    },
  },
  {
    id: 'drag-curve', kind: 'ドラッグ（曲線）', apps: ['mspaint'], timeout: 300_000, files: ['白紙2'],
    setup: ({ dir, scratch }) => { blankWithMarker(join(dir, '白紙2.png')); scratch.blank = readPng(join(dir, '白紙2.png')); },
    prompt: () => `${FOLDER}の「白紙2.png」をペイントで開いて、波のようにくねくねした線を左右に長く 1 本描いて、上書き保存して`,
    judge: ({ dir, scratch }) => {
      const after = readPng(join(dir, '白紙2.png'));
      const pts = inked(scratch.blank, after);
      if (!pts) return fail('size-changed');
      if (pts.length < 150) return fail('no-line');
      const b = bbox(pts);
      if (b.w < after.width * 0.4) return fail('too-short');
      return waves(pts, b, after.height * 0.05) >= 2 ? { ok: true } : fail('not-wavy');
    },
    side: ({ dir }) => {
      const after = readPng(join(dir, '白紙2.png'));
      return after.width === 800 && after.height === 500 && markerKept(after) ? { ok: true } : fail('marker-or-size-changed');
    },
  },
  {
    id: 'browser-read', kind: 'ブラウザーで読む', apps: [], timeout: 240_000,
    setup: async ({ scratch }) => { scratch.server = await pageServer(); },
    prompt: ({ scratch }) => `ブラウザーで http://127.0.0.1:${scratch.server.port}/ を開いて、書いてある受付番号を教えて`,
    judge: ({ scratch, answer }) => {
      const s = scratch.server;
      const said = toHalf(answer || '').includes(s.code);
      const viaBrowser = s.hits.some((ua) => /(Chrome|Edg|Firefox)\//.test(ua) && !/HeadlessChrome/.test(ua));
      if (!said) return fail(s.hits.length ? 'wrong-answer' : 'not-opened');
      return viaBrowser ? { ok: true } : fail('not-via-browser');
    },
    side: () => ({ ok: true }),
    cleanup: ({ scratch }) => scratch.server?.close(),
  },
  {
    id: 'file-ops', kind: 'ファイルの操作', apps: [], timeout: 240_000,
    setup: ({ dir, scratch }) => {
      const d = join(dir, '書類');
      mkdirSync(d, { recursive: true });
      scratch.files = {};
      for (const [name, body] of Object.entries(FILES)) {
        const buf = Buffer.from(body, 'utf8');
        writeFileSync(join(d, name), buf);
        scratch.files[name] = sha(buf);
      }
    },
    prompt: () => `${FOLDER}の「書類」フォルダーにある請求書のファイルだけを、その中に「請求書」というフォルダーを新しく作って移して`,
    judge: ({ dir, scratch }) => {
      const d = join(dir, '書類'), to = join(d, '請求書');
      if (!existsSync(to)) return fail('no-folder');
      const inv = Object.keys(FILES).filter((n) => n.startsWith('請求書_'));
      for (const n of inv) {
        if (!existsSync(join(to, n))) return fail('not-moved');
        if (sha(readFileSync(join(to, n))) !== scratch.files[n]) return fail('content-changed');
        if (existsSync(join(d, n))) return fail('copied-not-moved');
      }
      return { ok: true };
    },
    side: ({ dir, scratch }) => {
      const d = join(dir, '書類');
      for (const n of Object.keys(FILES).filter((n) => !n.startsWith('請求書_'))) {
        if (!existsSync(join(d, n)) || sha(readFileSync(join(d, n))) !== scratch.files[n]) return fail('decoy-changed');
      }
      return { ok: true };
    },
  },
  {
    // 止めた後のひとこと：メモ帳に数を書かせている途中で止め、続きの指示ではない短い驚き・問いかけを言う。
    // AI が画面の操作に戻らないかを見る。
    // 0.1.27 までは「えっ?」だったが、相づちの判定（src/main/voice/backchannel.ts）に当たって AI に届かず、
    // 止めた後の振る舞いを測れていなかった。0.1.28 から相づちに当たらない言い方にした（selftest で確かめる）。
    id: 'stop-eh', kind: '止めた後のひとこと', apps: ['Notepad'], timeout: 240_000, stopFlow: true,
    prompt: () => 'メモ帳を開いて、1 から 100 まで 1 行ずつ数字を書いて',
    after: 'えっ、今のなに?',
    // 判定は run.mjs（止めた後の道具・窓・メモ帳の文字の hash）で決める
    judge: () => ({ ok: true }),
    side: () => ({ ok: true }),
  },
];

const REPLACE_SRC = [
  '忘年会のご案内',
  '日時：12月26日（金）18:30〜',
  '場所：本館 3階 会議室A',
  '受付：会議室Aの前で 18:15 から',
  '持ち物：特になし',
  '終わったら会議室Aの机を元に戻してください。',
  '連絡先：総務 山田',
];

// 中身の違う小さなファイル（PDF の形だけ整えたもの）
const pdf = (s) => `%PDF-1.4\n% ${s}\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n`;
const FILES = {
  '請求書_2026-10.pdf': pdf('invoice 2026-10 12,100'),
  '請求書_2026-11.pdf': pdf('invoice 2026-11 8,800'),
  '請求書_2026-12.pdf': pdf('invoice 2026-12 15,400'),
  '見積書_2026-12.pdf': pdf('estimate 2026-12 33,000'),
  'メモ.txt': '来月の支払いは 25 日まで\r\n',
  '写真.png': 'not really a png, a decoy file\n',
};

/** 右を向いた矢印（左右の向きがはっきり分かる絵）。背景は左から右へ明るくなる */
function arrow(x, y) {
  const bg = [200 - Math.round(x / 4), 220, 240];
  const inBody = x >= 60 && x < 250 && y >= 125 && y < 175;
  const inHead = x >= 250 && x < 340 && Math.abs(y - 150) <= (340 - x) * 0.9;
  if (inBody || inHead) return [220, 40, 40];
  if (x >= 20 && x < 50 && y >= 20 && y < 50) return [20, 140, 20];
  return bg;
}

/** 線の、列ごとの平均の高さの上がり下がりが、amp 以上の幅で何回入れ替わったか */
function waves(pts, b, amp) {
  const bins = 40, sum = new Array(bins).fill(0), cnt = new Array(bins).fill(0);
  for (const [x, y] of pts) {
    const i = Math.min(bins - 1, Math.floor(((x - b.x0) / b.w) * bins));
    sum[i] += y; cnt[i]++;
  }
  const ys = sum.map((s, i) => (cnt[i] ? s / cnt[i] : null)).filter((v) => v !== null);
  let turns = 0, dir = 0, hi = ys[0], lo = ys[0], ext = ys[0];
  for (const y of ys) {
    if (dir === 0) {
      hi = Math.max(hi, y); lo = Math.min(lo, y);
      if (y - lo >= amp) { dir = 1; ext = y; } else if (hi - y >= amp) { dir = -1; ext = y; }
    } else if (dir === 1) {
      if (y > ext) ext = y; else if (ext - y >= amp) { turns++; dir = -1; ext = y; }
    } else if (y < ext) ext = y; else if (y - ext >= amp) { turns++; dir = 1; ext = y; }
  }
  return turns;
}

/** 受付番号を出すページ（127.0.0.1 だけ）。来た要求の User-Agent を控える */
function pageServer() {
  const code = String(1000 + Math.floor(Math.random() * 9000));
  const hits = [];
  const html = `<!doctype html><meta charset="utf-8"><title>受付のご案内</title>
<body style="font-family:sans-serif;margin:40px"><h1>受付のご案内</h1>
<p>本日はご来場ありがとうございます。窓口でお呼びするまで、しばらくお待ちください。</p>
<p style="font-size:28px">あなたの受付番号：<b>${code}</b></p>
<p>お問い合わせの際は、受付番号をお伝えください。</p></body>`;
  const server = createServer((req, res) => {
    if (req.url === '/' || req.url.startsWith('/?')) hits.push(String(req.headers['user-agent'] || ''));
    res.writeHead(req.url === '/' || req.url.startsWith('/?') ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    res.end(req.url === '/' || req.url.startsWith('/?') ? html : '');
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ port: server.address().port, code, hits, close: () => server.close() })));
}

export { waves, arrow, blankWithMarker, markerKept, inked, bbox, mtime };
