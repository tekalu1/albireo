// コンテンツの窓の画面写し：build した Albireo を ALBIREO_E_SHOTS 付きで起動し、モックと同じ机で撮って終わる。
// 使い方：npm run build && node tests/shots/content.mjs  → docs/shots/E/ に <状態>-<dark|light>.png・shots.txt
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import electron from 'electron';

const out = resolve('docs/shots/E');
// ALBIREO_E_ONLY=explain,table のように組を絞ったときは、ほかの組の写しを残す
if (!process.env.ALBIREO_E_ONLY) rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const user = resolve('temporary/e-shots-user');

const p = spawn(electron, ['.', `--user-data-dir=${user}`], {
  stdio: 'inherit',
  env: { ...process.env, ALBIREO_E_SHOTS: out },
});
const timer = setTimeout(() => { p.kill(); console.error('shots: timeout'); process.exit(1); }, 240_000);
p.on('exit', () => {
  clearTimeout(timer);
  const f = resolve(out, 'shots.txt');
  const log = existsSync(f) ? readFileSync(f, 'utf8') : '';
  console.log(log);
  const ok = log && !/error=|合図が来ませんでした/.test(log);
  console.log(ok ? 'shots: ok' : 'shots: NG');
  process.exit(ok ? 0 : 1);
});
