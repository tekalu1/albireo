// bench/results/*.jsonl を、版ごと・AI ごとの表にまとめて docs/bench/releases.md に書く。
//   node bench/summarize.mjs
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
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
const vkey = (v) => v.split('.').map((n) => n.padStart(6, '0')).join('.');

const files = readdirSync(RES).filter((n) => n.endsWith('.jsonl')).sort((a, b) => vkey(b).localeCompare(vkey(a)));
const out = [
  '# 版ごとの PC 操作のベンチマーク',
  '',
  '`bench/summarize.mjs` が `bench/results/<版>.jsonl` から作る（手で書き換えない）。頼みと判定は [harness.md](harness.md)。',
  '',
  '- 成功：頼みどおりの結果になった回の数 / 測った回の数',
  '- 余計な変化なし：頼んでいない所（同じファイルのほかの行・ほかのファイル・人の窓やフォルダー）が変わらなかった回の数',
  '- 時間・道具・往復：中央値。往復は AI（LLM）への要求の数',
  '- シェル入力：シェルのコマンドでマウスやキーを動かした回数（SetCursorPos・SendKeys など）の合計',
  '- 理由：失敗の理由の記号と回数',
  '',
];
for (const f of files) {
  const rows = readFileSync(join(RES, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const v = f.replace(/\.jsonl$/, '');
  out.push(`## ${v}`, '');
  const MODE = { direct: 'MSI の画面で直接', sandbox: 'Windows Sandbox' };
  for (const group of [...new Set(rows.map((r) => `${r.model}|${r.mode}`))]) {
    const [model, mode] = group.split('|');
    const same = (r) => r.model === model && r.mode === mode;
    const mine = rows.filter((r) => same(r) && !r.skipped);
    const skipped = rows.filter((r) => same(r) && r.skipped).length;
    out.push(`### ${model}（${MODE[mode] ?? mode}）`, '');
    out.push('| 頼み | 種類 | 成功 | 余計な変化なし | 時間 | 道具 | 往復 | シェル入力 | 入力トークン | 理由 |');
    out.push('|---|---|---|---|---|---|---|---|---|---|');
    for (const t of TASKS) {
      const g = mine.filter((r) => r.task === t.id);
      if (!g.length) continue;
      const why = {};
      for (const r of g) for (const w of [r.why, r.sideWhy, r.error && 'error', r.timeout && 'timeout']) if (w) why[w] = (why[w] ?? 0) + 1;
      const tok = median(g.map((r) => (r.tokIn ?? 0) + (r.cacheRead ?? 0) || null));
      out.push(`| ${t.id} | ${t.kind} | ${g.filter((r) => r.ok).length}/${g.length} | ${g.filter((r) => r.side !== false).length}/${g.length} | ${sec(median(g.map((r) => r.ms)))} | ${num(median(g.map((r) => r.tools)))} | ${num(median(g.map((r) => r.llm)))} | ${sum(g.map((r) => r.shellInput))} | ${tok == null ? '-' : Math.round(tok / 1000) + 'k'} | ${Object.entries(why).map(([k, n]) => `${k}×${n}`).join(' ') || ''} |`);
    }
    const ok = mine.filter((r) => r.ok).length;
    out.push(`| **計** | | **${ok}/${mine.length}** | ${mine.filter((r) => r.side !== false).length}/${mine.length} | ${sec(sum(mine.map((r) => r.ms)))}（合計） | ${sum(mine.map((r) => r.tools))}（合計） | ${sum(mine.map((r) => r.llm))}（合計） | ${sum(mine.map((r) => r.shellInput))} | ${Math.round(sum(mine.map((r) => (r.tokIn ?? 0) + (r.cacheRead ?? 0))) / 1000)}k（合計） | ${skipped ? `数えなかった回 ${skipped}` : ''} |`);
    out.push('');
  }
}
writeFileSync(OUT, out.join('\n'));
console.log(`wrote ${OUT}`);
