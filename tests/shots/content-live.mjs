// 本物の重ね窓（透明・焦点を取らない）で、出す・並べる・閉じるを通す。
// 使い方：npm run build && node tests/shots/content-live.mjs  → docs/shots/E/live-*.png・live.txt
// 画面の右に数秒、窓が出る（人の窓は操作しない）
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import electron from 'electron';

const out = resolve('docs/shots/E');
mkdirSync(out, { recursive: true });
const p = spawn(electron, ['.', `--user-data-dir=${resolve('temporary/e-live-user')}`], {
  stdio: 'inherit',
  env: { ...process.env, ALBIREO_E_LIVE: out },
});
const timer = setTimeout(() => { p.kill(); console.error('live: timeout'); process.exit(1); }, 90_000);
p.on('exit', () => {
  clearTimeout(timer);
  const f = resolve(out, 'live.txt');
  const log = existsSync(f) ? readFileSync(f, 'utf8') : '';
  console.log(log);
  const ok = log && !/error=|ありません/.test(log) && /閉じました/.test(log);
  console.log(ok ? 'live: ok' : 'live: NG');
  process.exit(ok ? 0 : 1);
});
