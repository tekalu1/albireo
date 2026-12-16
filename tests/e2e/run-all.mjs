// 通しの確かめを全部流す：入れる → text → voice → browser → desktop → content → 報告 → 外す。
//   op run --env-file=<ALBIREO_E2E_KEY=op://… だけのファイル> -- node tests/e2e/run-all.mjs [インストーラー] [入れる先]
// 重い（窓と音）ので、他の試験と重ねない。flow は 1 本ずつ順に流す。
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ROOT } from './lib.mjs';

const installer = resolve(process.argv[2] ?? join(ROOT, 'release', 'Albireo-0.1.0-win-x64.exe'));
const dir = resolve(process.argv[3] ?? join(ROOT, 'temporary', 'e2e-installed'));
const exe = join(dir, 'Albireo.exe');
const node = (file, ...args) => spawnSync(process.execPath, [join(ROOT, 'tests', 'e2e', file), ...args], { stdio: 'inherit', cwd: ROOT }).status;

const results = {};
results.install = node('flow-install.mjs', installer, dir);
if (results.install === 0) {
  for (const id of ['onboard', 'text', 'voice', 'browser', 'desktop', 'content']) results[id] = node(`flow-${id}.mjs`, exe);
}
node('report.mjs', installer);
const un = join(dir, 'Uninstall Albireo.exe');
if (existsSync(un)) {
  spawnSync(un, ['/S', '/currentuser'], { stdio: 'ignore' });
  // NSIS の消す側は自分を一時フォルダーへ写して先に戻る。入れた先が消えるまで待つ（次の入れ直しが EPERM にならないように）
  for (let t = 0; t < 60 && existsSync(join(dir, 'Albireo.exe')); t++) await new Promise((r) => setTimeout(r, 1000));
}
console.log(JSON.stringify(results));
process.exit(Object.values(results).every((c) => c === 0) ? 0 : 1);
