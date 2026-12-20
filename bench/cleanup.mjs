// 測定で走らせた Claude Code の会話の残り（~/.claude と claude-cli-nodejs の Cache）を消す。
// run.mjs は 1 回ごとと測定の終わりに同じ片付けをする。これは、前の版の仕組みで溜まった分や、落ちた測定の分を消すためのもの。
// 使い方：node bench/cleanup.mjs [--dry-run] [--work <dir>]
//   --dry-run  消さずに、対象の作業場所（置き場の名前）と数だけ出す
// 対象は作業場所が <work>/run/ud-* か <work>/run/template-* の agent-work のものだけ。人のほかの会話には触らない。
import { homedir } from 'node:os';
import { join } from 'node:path';
import { encodeCwd, findLeftovers, removeTargets } from './lib/claude-leftovers.mjs';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const dry = process.argv.includes('--dry-run');
const run = join(arg('work', join(homedir(), 'albireo-bench-work')), 'run');

const targets = findLeftovers({ run });
const head = encodeCwd(run);
// 念のため：対象の名前がどれもベンチマーク用の作業場所で始まることを確かめてから消す
const stray = targets.filter((t) => !t.name.startsWith(head));
if (stray.length) { console.error(`ベンチマーク用でない作業場所が混じった。消さずに止める: ${stray.length}`); process.exit(1); }

const paths = targets.reduce((s, t) => s + t.paths.length, 0);
const ids = targets.reduce((s, t) => s + t.ids.length, 0);
console.log(`作業場所 ${targets.length}（会話 ${ids}・パス ${paths}）`);
for (const t of targets) console.log(`  ${t.name.slice(head.length + 1)}  会話 ${t.ids.length}・パス ${t.paths.length}`);
if (dry || !targets.length) process.exit(0);
const failed = removeTargets(targets);
const after = findLeftovers({ run }).reduce((s, t) => s + t.paths.length, 0);
console.log(`消した。消せなかった ${failed}・残り ${after}`);
process.exit(failed || after ? 1 : 0);
