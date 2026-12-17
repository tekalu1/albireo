// 止める仕組みの画面写し：build した Albireo を煙試験と同じ見えない窓（ALBIREO_SMOKE_DIR）で起動し、
// 吹き出し・入力欄・マウスを借りる知らせの各状態を capturePage で撮る（src/main/stop-shots.ts）。人の前面の窓・OS の入力に触らない。
// 使い方：npm run build && node tests/shots/stop-shots.mjs  → docs/shots/stop/app/<テーマ>-<場所>-<状態>-<倍率>.png
// 表示倍率は 100・150・200% を --force-device-scale-factor で起動し直して撮る。
// 比べの絵（モックと並べる）は python tests/shots/stop-compare.py。
// userData は temporary/stop-shots-user に分ける（本物のキー・設定に触らない）。
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import electron from 'electron';

const out = resolve('docs/shots/stop/app');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const user = resolve('temporary/stop-shots-user');
const TIMEOUT = 300_000;

function run(scale) {
  return new Promise((ok) => {
    rmSync(user, { recursive: true, force: true });
    const p = spawn(electron, ['.', `--user-data-dir=${user}`, `--force-device-scale-factor=${scale}`], {
      stdio: 'inherit',
      env: { ...process.env, ALBIREO_SMOKE_DIR: resolve('temporary/stop-shots-smoke'), ALBIREO_STOP_SHOTS: out },
    });
    const timer = setTimeout(() => { p.kill(); console.error('stop-shots: timeout', scale); ok(''); }, TIMEOUT);
    p.on('exit', () => {
      clearTimeout(timer);
      let log = '';
      try { log = readFileSync(resolve(out, `shots-${Math.round(scale * 100)}.txt`), 'utf8'); } catch { /* 書かれなかった */ }
      ok(log);
    });
  });
}

let ok = true;
// 引数で倍率を絞れる（例：node tests/shots/stop-shots.mjs 1）
const scales = process.argv.slice(2).map(Number).filter(Boolean);
for (const scale of scales.length ? scales : [1, 1.5, 2]) {
  const log = await run(scale);
  console.log(`--- ${scale * 100}%\n${log}`);
  ok &&= log.includes('errors=[]') && !log.includes('error=') && log.includes('panel-resumed');
}
console.log(ok ? 'stop-shots: ok' : 'stop-shots: NG');
process.exit(ok ? 0 : 1);
