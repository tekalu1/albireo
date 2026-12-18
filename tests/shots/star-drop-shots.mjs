// 星へドロップした添付（承認済み 2026-12-19）の画面写し：build した Albireo を煙試験と同じ見えない窓（ALBIREO_SMOKE_DIR）で起動し、
// 惑星の軌道・開いた画面の添付の行・送ったあとの頼みの行を capturePage で撮る（src/main/star-drop-shots.ts）。
// 使い方：npm run build && node tests/shots/star-drop-shots.mjs → docs/shots/star-drop/app/*.png
// userData は temporary/star-drop-shots-user に分ける（本物のキー・設定に触らない）。
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import electron from 'electron';

const out = resolve('docs/shots/star-drop/app');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const user = resolve('temporary/star-drop-shots-user');
const TIMEOUT = 180_000;
const scale = Number(process.argv[2]) || 1;

rmSync(user, { recursive: true, force: true });
const p = spawn(electron, ['.', `--user-data-dir=${user}`, `--force-device-scale-factor=${scale}`], {
  stdio: 'inherit',
  env: {
    ...process.env,
    ALBIREO_SMOKE_DIR: resolve('temporary/star-drop-shots-smoke'),
    ALBIREO_STAR_DROP_SHOTS: out,
    ALBIREO_STAR_DROP_FIXTURE: resolve('tests/e2e/content-fixtures/sales.png'),
  },
});
const timer = setTimeout(() => { p.kill(); console.error('star-drop-shots: timeout'); process.exit(1); }, TIMEOUT);
p.on('exit', () => {
  clearTimeout(timer);
  let log = '';
  try { log = readFileSync(resolve(out, `shots-${Math.round(scale * 100)}.txt`), 'utf8'); } catch { /* 書かれなかった */ }
  console.log(log);
  const ok = log.includes('errors=[]') && !log.includes('error=') && log.includes('orb-hidden-after-used=true');
  console.log(ok ? 'star-drop-shots: ok' : 'star-drop-shots: NG');
  process.exit(ok ? 0 : 1);
});
