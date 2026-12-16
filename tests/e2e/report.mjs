// docs/verify/results/*.json から docs/verify/report.md を作る。
//   node tests/e2e/report.mjs [exe の説明]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.mjs';

const ORDER = ['install', 'onboard', 'text', 'voice', 'browser', 'desktop', 'content', 'nexus'];
const dir = join(ROOT, 'docs', 'verify', 'results');
const flows = ORDER.map((id) => join(dir, `${id}.json`)).filter(existsSync).map((p) => JSON.parse(readFileSync(p, 'utf8')));
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

let md = '# 通しの確かめ（単位 G）\n\n';
md += '入れた Albireo.exe（NSIS・署名なし）を、見えない窓（不透明度 0・焦点なし・タスクバーなし）で動かして確かめた結果です。\n';
md += '人の前面の窓・キー入力・マウスには触れていません。画面写しは Playwright の `page.screenshot`（`docs/shots/G/`）です。\n\n';
md += `実行: ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC${process.argv[2] ? ` / ${process.argv[2]}` : ''}\n\n`;
md += '再実行: `op run --env-file=<鍵の op 参照だけのファイル> -- node tests/e2e/run-all.mjs [インストーラー]`（鍵は `ALBIREO_E2E_KEY`。値は書かない）\n\n';
md += '## 結果の一覧\n\n| 流れ | 結果 | 手順 | 時間 |\n|---|---|---|---|\n';
// 手で書いた所見（docs/verify/findings.md）があれば、一覧の後ろに付ける
const findings = join(ROOT, 'docs', 'verify', 'findings.md');
const tail = existsSync(findings) ? `\n${readFileSync(findings, 'utf8').trim()}\n` : '';
for (const f of flows) {
  const ng = f.steps.filter((s) => !s.ok).length;
  md += `| ${cell(f.title)}（\`${f.id}\`） | ${f.ok ? '通った' : `失敗 ${ng}`} | ${f.steps.length} | ${(f.ms / 1000).toFixed(0)} 秒 |\n`;
}
md += tail;
for (const f of flows) {
  md += `\n## ${f.title}（${f.id}）：${f.ok ? '通った' : '失敗あり'}\n\n| # | 確かめ | 結果 | 時間 | 中身 |\n|---|---|---|---|---|\n`;
  f.steps.forEach((s, i) => { md += `| ${i + 1} | ${cell(s.name)} | ${s.ok ? 'OK' : 'NG'} | ${(s.ms / 1000).toFixed(1)}s | ${cell(s.detail)} |\n`; });
  if (f.notes?.length) md += `\n注: ${f.notes.map(cell).join(' / ')}\n`;
  if (f.shots?.length) md += `\n${f.shots.map((s) => `![${s}](../shots/G/${s})`).join('\n')}\n`;
}
writeFileSync(join(ROOT, 'docs', 'verify', 'report.md'), md);
console.log(`docs/verify/report.md を書いた（${flows.length} 本）`);
