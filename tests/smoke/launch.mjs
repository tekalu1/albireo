// 起動の煙試験：build した Albireo を起動し、星・メインの画面・返事を撮って終わる。
// 使い方：npm run build && npm run test:smoke  → docs/shots/smoke/ に 01-orb.png・02-panel.png・03-reply.png・smoke.txt
// 別の設定で動くよう、userData は temporary/smoke-user に分ける。
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import electron from 'electron';

const out = resolve('docs/shots/smoke');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const user = resolve('temporary/smoke-user');

const p = spawn(electron, ['.', `--user-data-dir=${user}`], {
  stdio: 'inherit',
  env: { ...process.env, ALBIREO_SMOKE_DIR: out },
});
const timer = setTimeout(() => { p.kill(); console.error('smoke: timeout'); process.exit(1); }, 60_000);
p.on('exit', () => {
  clearTimeout(timer);
  const log = readFileSync(resolve(out, 'smoke.txt'), 'utf8');
  console.log(log);
  const ok = log.includes('typed=true') && log.includes('canvas=true') && /caption=.*受け取りました/.test(log);
  console.log(ok ? 'smoke: ok' : 'smoke: NG');
  process.exit(ok ? 0 : 1);
});
