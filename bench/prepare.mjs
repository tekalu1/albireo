// 出した版（GitHub の Release）の Windows のインストーラーを取ってきて、測れる形にする。
//   node bench/prepare.mjs --version 0.1.21            : 7-Zip で展開するだけ（PC に入れない。ショートカットも登録も作らない）
//   node bench/prepare.mjs --version 0.1.21 --install  : インストーラーを /S /currentuser で入れる（使い捨ての Windows Sandbox の中用）
// 置き場は ~/albireo-bench-work（リポジトリの外）。Albireo.exe の場所を 1 行で出す。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const version = arg('version');
if (!version) { console.error('--version が要る'); process.exit(2); }
const repo = arg('repo', 'tekalu1/albireo');
const work = arg('work', join(homedir(), 'albireo-bench-work'));
const dl = join(work, 'dl', version);
const appDir = join(work, 'app', version);
const SEVEN = arg('7z', 'C:\\Program Files\\7-Zip\\7z.exe');

mkdirSync(dl, { recursive: true });
let setup = readdirSync(dl).find((n) => /^Albireo-.*-win-x64\.exe$/.test(n));
if (!setup) {
  execFileSync('gh', ['release', 'download', `v${version}`, '-R', repo, '-p', 'Albireo-*-win-x64.exe', '-D', dl, '--clobber'], { stdio: 'inherit' });
  setup = readdirSync(dl).find((n) => /^Albireo-.*-win-x64\.exe$/.test(n));
}
if (!setup) { console.error('インストーラーが Release に無い'); process.exit(1); }

if (process.argv.includes('--install')) {
  execFileSync(join(dl, setup), ['/S', '/currentuser', `/D=${appDir}`], { stdio: 'inherit' });
} else if (!existsSync(join(appDir, 'Albireo.exe'))) {
  // NSIS のインストーラーの中の app-64.7z を取り出して、もう一度展開する
  const tmp = join(work, 'x', version);
  rmSync(tmp, { recursive: true, force: true });
  execFileSync(SEVEN, ['x', '-y', `-o${tmp}`, join(dl, setup), '$PLUGINSDIR/app-64.7z'], { stdio: 'ignore' });
  execFileSync(SEVEN, ['x', '-y', `-o${appDir}`, join(tmp, '$PLUGINSDIR', 'app-64.7z')], { stdio: 'ignore' });
  rmSync(tmp, { recursive: true, force: true });
}
if (!existsSync(join(appDir, 'Albireo.exe'))) { console.error('Albireo.exe ができない'); process.exit(1); }
console.log(join(appDir, 'Albireo.exe'));
