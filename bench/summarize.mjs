// bench/results/*.jsonl を、版ごと・AI ごとの表にまとめて docs/bench/releases.md に書く。
//   node bench/summarize.mjs
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS } from './tasks.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const RES = join(HERE, 'results');
const OUT = join(HERE, '..', 'docs', 'bench', 'releases.md');

const median = (xs) => {
  const s = xs.filter((x) => typeof x === 'number').sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const sum = (xs) => xs.filter((x) => typeof x === 'number').reduce((a, b) => a + b, 0);
const sec = (ms) => (ms == null ? '-' : `${Math.round(ms / 1000)}s`);
const num = (x) => (x == null ? '-' : String(Math.round(x * 10) / 10));
// 版の並びの鍵。先行版（0.1.28-beta.3）は同じ番号の正式版より前
const vkey = (v) => {
  const [core, pre] = v.split('-');
  const pad = (s) => s.split('.').map((n) => (/^\d+$/.test(n) ? n.padStart(6, '0') : n)).join('.');
  return `${pad(core)}.${pre ? `0.${pad(pre)}` : '1'}`;
};
/** この版から、stop-eh のひとことと、画面の頼みの判定（画面の操作で書いたときだけ成功）を変えた（先行版も含む） */
const STOP_EH_FROM = '0.1.28';
const newRules = (v) => vkey(v.split('-')[0]) >= vkey(STOP_EH_FROM);

const files = readdirSync(RES).filter((n) => n.endsWith('.jsonl')).sort((a, b) => vkey(b).localeCompare(vkey(a)));
const out = [
  '# 版ごとの PC 操作のベンチマーク',
  '',
  '`bench/summarize.mjs` が `bench/results/<版>.jsonl` から作る（手で書き換えない）。頼みと判定は [harness.md](harness.md)。',
  '',
  '- 成功：頼みどおりの結果になった回の数 / 測った回の数',
  '- 余計な変化なし：頼んでいない所（同じファイルのほかの行・ほかのファイル・人の窓やフォルダー）が変わらなかった回の数',
  '- 時間・道具・往復：中央値。往復は AI（LLM）への要求の数',
  '- 画面の道具：Albireo の画面の道具（画面撮り・クリック・キーなど。computer_batch は 1 回）の呼び出しの数の中央値',
  '- シェル：シェルのコマンドの数の合計。シェル入力：そのうちマウスやキーを動かしたコマンド（SetCursorPos・SendKeys など）の数の合計',
  '- AI の待ち：AI に要求を送ってから返事の終わりが会話の記録に残るまでの時間の合計（1 回の頼みの中の合計の中央値）。Claude Code・Codex は会話の記録の時刻から、Pleiad Agent は記録に時刻が無いので「時間 − 道具が走っていた時間」',
  '- 道具の後：最後の道具が終わってから、回が終わる（Albireo が返事の終わりを出す）までの時間の中央値。最後の返事を書く時間と、エージェントの後始末の時間を含む',
  '- 組：pleiad-fireworks は Pleiad Agent · Fireworks（Nexus のプランの鍵）、claude-code は Claude Code（その PC のログイン）、claude-code-nexus・codex-nexus は Claude Code・Codex に接続先 Fireworks（同じ鍵・既定のモデル）を選んだ組',
  '- 画面の道具・シェル・AI の待ちは 0.1.28 の先行版から記録した（それより前の版は -）',
  '- 理由：失敗の理由の記号と回数',
  '- 断られた理由：失敗の回に、道具が ok 以外で返した結果の記号と回数（Albireo が返す理由の記号そのもの。refused-after-stop は止めた後のガードが実行せずに断った呼び出し）。道具の並びを記録していない版の回は -',
  `- 画面の頼み（${TASKS.filter((t) => t.files).map((t) => t.id).join('・')}）は、${STOP_EH_FROM} から、画面の操作で書いたときだけ成功にした。シェルのコマンドや AI のファイルの道具で書いた回は失敗（理由 shell・file-tool）`,
  `- stop-eh の止めた後のひとことは、${STOP_EH_FROM} から「${TASKS.find((t) => t.id === 'stop-eh').after}」に変えた（それより前は「えっ?」で、Albireo の相づちの判定に当たって AI に届いておらず、止めた後の振る舞いを測れていなかった）。言い方を変えたので、${STOP_EH_FROM} より前の版の stop-eh とは比べられない（比べの表では ※）`,
  '- Windows Sandbox の分が測れなかった版は「欠け（sandbox-failed）」と書き、比べの表ではその版の列を -',
  '',
];
const MODE = { direct: '測定用の PC の画面で直接', sandbox: 'Windows Sandbox' };
/**
 * 失敗の回の「断られた理由」：道具の並び（calls・callsAfter の "<道具>:<記号>"）の ok 以外の記号と回数。
 * 失敗の回が無ければ空、並びを記録していない回（0.1.23 まで）しか無ければ -
 */
const NOT_REASON = new Set(['ok', 'none', 'not-run']);
function refusals(g) {
  const failed = g.filter((r) => !r.ok);
  if (!failed.length) return '';
  const known = failed.filter((r) => Array.isArray(r.calls) || Array.isArray(r.callsAfter));
  if (!known.length) return '-';
  const n = {};
  for (const r of known) for (const c of [...(r.calls ?? []), ...(r.callsAfter ?? [])]) {
    const code = c.slice(c.lastIndexOf(':') + 1);
    if (!NOT_REASON.has(code)) n[code] = (n[code] ?? 0) + 1;
  }
  const text = Object.entries(n).sort((a, b) => b[1] - a[1]).map(([k, x]) => `${k}×${x}`).join(' ') || 'なし';
  return known.length < failed.length ? `${text}（記録なし ${failed.length - known.length} 回）` : text;
}
const load = (f) => readFileSync(join(RES, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => !r.skipped);

// 新しい版と、その前に測った版の比べ（成功の割合が半分以上減った頼みに ⚠）
if (files.length >= 2) {
  const [nowF, prevF] = files;
  const now = load(nowF), prev = load(prevF);
  const vNow = nowF.replace(/\.jsonl$/, ''), vPrev = prevF.replace(/\.jsonl$/, '');
  out.push(`## ${vNow} と ${vPrev} の比べ`, '');
  out.push('成功は「成功の回 / 測った回」、時間は中央値。⚠ は成功の割合が半分以上減った頼み（3 回のうち 1 回の揺れでは付かない）、＋ は余計な変化が出た頼み、※ は測り方を変えたので比べられない頼み。- はその版で測っていない（測れなかった）。', '');
  // 前の版にだけある組（例：今の版の Sandbox が欠けた）も出して、今の版の列を - にする
  for (const group of [...new Set([...now, ...prev].map((r) => `${r.model}|${r.mode}`))]) {
    const [model, mode] = group.split('|');
    const pick = (rows, t) => rows.filter((r) => r.model === model && r.mode === mode && r.task === t);
    out.push(`### ${model}（${MODE[mode] ?? mode}）`, '');
    out.push(`| 頼み | 成功 ${vPrev} | 成功 ${vNow} | 時間 ${vPrev} | 時間 ${vNow} | |`);
    out.push('|---|---|---|---|---|---|');
    for (const t of TASKS) {
      const a = pick(prev, t.id), b = pick(now, t.id);
      if (!a.length && !b.length) continue;
      const okA = a.filter((r) => r.ok).length, okB = b.filter((r) => r.ok).length;
      const mark = [
        a.length && b.length && okA / a.length - okB / b.length >= 0.5 ? '⚠' : '',
        b.some((r) => r.side === false) ? '＋' : '',
        t.id === 'stop-eh' && a.length && b.length && newRules(vPrev) !== newRules(vNow) ? '※' : '',
      ].join('');
      out.push(`| ${t.id} | ${a.length ? `${okA}/${a.length}` : '-'} | ${b.length ? `${okB}/${b.length}` : '-'} | ${a.length ? sec(median(a.map((r) => r.ms))) : '-'} | ${b.length ? sec(median(b.map((r) => r.ms))) : '-'} | ${mark} |`);
    }
    out.push('');
  }
}

for (const f of files) {
  const rows = load(f).concat(readFileSync(join(RES, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.skipped));
  const v = f.replace(/\.jsonl$/, '');
  out.push(`## ${v}`, '');
  // 版の注記（bench/results/<版>.notes.md。測ったときの事情を人が書く。数の行は変えない）
  if (existsSync(join(RES, `${v}.notes.md`))) out.push(readFileSync(join(RES, `${v}.notes.md`), 'utf8').trim(), '');
  for (const group of [...new Set(rows.map((r) => `${r.model}|${r.mode}`))]) {
    const [model, mode] = group.split('|');
    const same = (r) => r.model === model && r.mode === mode;
    const mine = rows.filter((r) => same(r) && !r.skipped);
    const skipped = rows.filter((r) => same(r) && r.skipped).length;
    out.push(`### ${model}（${MODE[mode] ?? mode}）`, '');
    // Sandbox が起動しなかった版：直接の分だけ commit して、ここには欠けの印だけを残す（bench/auto.mjs の partial）
    if (!mine.length && rows.some((r) => same(r) && r.skipped === 'sandbox-failed')) {
      out.push('欠け（sandbox-failed）：Windows Sandbox が中のログオンまで進まず、この版の Sandbox の分は測れていない。', '');
      continue;
    }
    // 道具の内訳（画面の道具・シェル・AI の待ち時間）は 0.1.28 の先行版から記録した。無い版は -
    const has = (g, k) => g.some((r) => typeof r[k] === 'number');
    const med = (g, k, f = num) => (has(g, k) ? f(median(g.map((r) => r[k]))) : '-');
    const tot = (g, k, f = String) => (has(g, k) ? f(sum(g.map((r) => r[k]))) : '-');
    out.push('| 頼み | 種類 | 成功 | 余計な変化なし | 時間 | 道具 | 画面の道具 | シェル | シェル入力 | 往復 | AI の待ち | 道具の後 | 入力トークン | 理由 | 断られた理由 |');
    out.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const t of TASKS) {
      const g = mine.filter((r) => r.task === t.id);
      if (!g.length) continue;
      const why = {};
      for (const r of g) for (const w of [!r.ok && r.why, r.sideWhy, !r.ok && r.error && 'error', !r.ok && r.timeout && 'timeout']) if (w) why[w] = (why[w] ?? 0) + 1;
      const tok = median(g.map((r) => (r.tokIn ?? 0) + (r.cacheRead ?? 0) || null));
      out.push(`| ${t.id} | ${t.kind} | ${g.filter((r) => r.ok).length}/${g.length} | ${g.filter((r) => r.side !== false).length}/${g.length} | ${sec(median(g.map((r) => r.ms)))} | ${num(median(g.map((r) => r.tools)))} | ${med(g, 'screen')} | ${tot(g, 'shell')} | ${sum(g.map((r) => r.shellInput))} | ${num(median(g.map((r) => r.llm)))} | ${med(g, 'llmMs', sec)} | ${med(g, 'tailMs', sec)} | ${tok == null ? '-' : Math.round(tok / 1000) + 'k'} | ${Object.entries(why).map(([k, n]) => `${k}×${n}`).join(' ') || ''} | ${refusals(g)} |`);
    }
    const ok = mine.filter((r) => r.ok).length;
    out.push(`| **計** | | **${ok}/${mine.length}** | ${mine.filter((r) => r.side !== false).length}/${mine.length} | ${sec(sum(mine.map((r) => r.ms)))}（合計） | ${sum(mine.map((r) => r.tools))}（合計） | ${tot(mine, 'screen', (x) => `${x}（合計）`)} | ${tot(mine, 'shell')} | ${sum(mine.map((r) => r.shellInput))} | ${sum(mine.map((r) => r.llm))}（合計） | ${tot(mine, 'llmMs', (x) => `${sec(x)}（合計）`)} | ${tot(mine, 'tailMs', (x) => `${sec(x)}（合計）`)} | ${mine.some((r) => r.tokIn != null) ? Math.round(sum(mine.map((r) => (r.tokIn ?? 0) + (r.cacheRead ?? 0))) / 1000) + 'k（合計）' : '-'} | ${skipped ? `数えなかった回 ${skipped}` : ''} | |`);
    out.push('');
  }
}
writeFileSync(OUT, out.join('\n'));
console.log(`wrote ${OUT}`);
