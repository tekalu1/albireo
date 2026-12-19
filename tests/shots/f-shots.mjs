// 単位 F の画面写し：build した Albireo を ALBIREO_SHOT_DIR を付けて起動し、オンボーディングと設定の
// 各状態を capturePage で撮る（見えない窓。人の前面の窓に触らない）。
// 使い方：npm run build && node tests/shots/f-shots.mjs [名前の頭]  → docs/shots/F/*.png・shots.txt
// 別の設定で動くよう、userData は temporary/shots-user に分ける（本物のキー・設定に触らない）。
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import electron from 'electron';

const out = resolve('docs/shots/F');
mkdirSync(out, { recursive: true });
const user = resolve('temporary/shots-user');
rmSync(user, { recursive: true, force: true });

const only = process.argv[2] ?? '';
const p = spawn(electron, ['.', ...(only.startsWith('fast') ? ['--force-device-scale-factor=1'] : []), `--user-data-dir=${user}`], {
  stdio: 'inherit',
  env: { ...process.env, ALBIREO_SHOT_DIR: out, ALBIREO_SHOT_ONLY: only },
});
const timer = setTimeout(() => { p.kill(); console.error('shots: timeout'); process.exit(1); }, 180_000);
p.on('exit', () => {
  clearTimeout(timer);
  const log = readFileSync(resolve(out, 'shots.txt'), 'utf8');
  console.log(log);
  const ok = !/NG|errors=/.test(log);
  console.log(ok ? 'shots: ok' : 'shots: NG');
  process.exit(ok ? 0 : 1);
});
