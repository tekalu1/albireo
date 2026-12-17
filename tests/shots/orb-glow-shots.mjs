// 星のキャラの影の見比べ：build した Albireo を煙試験と同じ見えない窓（ALBIREO_SMOKE_DIR）で起動し、
// 案（--sh-orb-art）× 地（白・明るい灰・暗い・写真）× テーマを capturePage で撮る（src/main/orb-shots.ts）。人の前面の窓に触らない。
// 使い方：npm run build && node tests/shots/orb-glow-shots.mjs <plan.json> <出力のフォルダー>
//   plan.json：{ variants: { 名前: { dark: 値|null, light: 値|null } }, grounds: { 名前: CSS の background }, photo?: 画像のパス }
// 並べた絵は python tests/shots/orb-glow-grid.py <出力のフォルダー> <docs のフォルダー>。
// userData は temporary/orb-shots-user に分ける（本物のキー・設定に触らない）。
// --real を付けると実画面で撮る：星を見える形で出し、後ろに白い窓（自前・中身なし）を置いて、画面ごと撮った絵から星の周りだけを切り出す。
//   窓は前に出るが焦点は取らない・入力は下へ通す。右下の角に別の Albireo が居るときは --shift=<DIP> で左へずらして置く。
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import electron from 'electron';

const flags = process.argv.slice(2).filter((a) => a.startsWith('--'));
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const real = flags.includes('--real');
const shift = flags.find((f) => f.startsWith('--shift='))?.slice('--shift='.length) ?? '0';
const plan = resolve(args[0] ?? 'tests/shots/orb-glow-plan.json');
const out = resolve(args[1] ?? 'temporary/orb-shots');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const user = resolve('temporary/orb-shots-user');
rmSync(user, { recursive: true, force: true });

const p = spawn(electron, ['.', `--user-data-dir=${user}`], {
  stdio: 'inherit',
  env: { ...process.env, ALBIREO_SMOKE_DIR: resolve('temporary/orb-shots-smoke'), ALBIREO_ORB_SHOTS: out, ALBIREO_ORB_PLAN: plan,
    ...(real ? { ALBIREO_ORB_REAL: '1', ALBIREO_ORB_SHIFT: shift } : {}) },
});
const timer = setTimeout(() => { p.kill(); console.error('orb-shots: timeout'); process.exit(1); }, 300_000);
p.on('exit', () => {
  clearTimeout(timer);
  const log = readFileSync(resolve(out, 'shots.txt'), 'utf8');
  console.log(log);
  const ok = log.includes('done') && !log.includes('error=');
  console.log(ok ? 'orb-shots: ok' : 'orb-shots: NG');
  process.exit(ok ? 0 : 1);
});
