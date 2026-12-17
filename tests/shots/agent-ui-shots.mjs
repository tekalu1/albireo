// 作業中の画面の直し（承認済みモック agent-ui の 01〜05）の画面写し：build した Albireo を煙試験と同じ見えない窓（ALBIREO_SMOKE_DIR）で起動し、
// 札・借りる知らせ・ログインと確認の頼み・縮み絵の各状態を capturePage で撮る（src/main/agent-ui-shots.ts）。人の前面の窓・OS の入力に触らない。
// 使い方：npm run build && node tests/shots/agent-ui-shots.mjs  → docs/shots/agent-ui/app/<テーマ>-<場所>-<状態>-<倍率>.png
// 表示倍率は 100・150・200% を --force-device-scale-factor で起動し直して撮る。
// 比べの絵（モックと並べる）は python tests/shots/agent-ui-compare.py。
// userData は temporary/agent-ui-shots-user に分ける（本物のキー・設定に触らない）。
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import electron from 'electron';

const out = resolve('docs/shots/agent-ui/app');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const user = resolve('temporary/agent-ui-shots-user');
const TIMEOUT = 300_000;

function run(scale) {
  return new Promise((ok) => {
    rmSync(user, { recursive: true, force: true });
    const p = spawn(electron, ['.', `--user-data-dir=${user}`, `--force-device-scale-factor=${scale}`], {
      stdio: 'inherit',
      env: { ...process.env, ALBIREO_SMOKE_DIR: resolve('temporary/agent-ui-shots-smoke'), ALBIREO_AGENT_UI_SHOTS: out, ALBIREO_AGENT_UI_FIXTURE: resolve("tests/e2e/content-fixtures/sales.png") },
    });
    const timer = setTimeout(() => { p.kill(); console.error('agent-ui-shots: timeout', scale); ok(''); }, TIMEOUT);
    p.on('exit', () => {
      clearTimeout(timer);
      let log = '';
      try { log = readFileSync(resolve(out, `shots-${Math.round(scale * 100)}.txt`), 'utf8'); } catch { /* 書かれなかった */ }
      ok(log);
    });
  });
}

let ok = true;
// 引数で倍率を絞れる（例：node tests/shots/agent-ui-shots.mjs 1）
const scales = process.argv.slice(2).map(Number).filter(Boolean);
for (const scale of scales.length ? scales : [1, 1.5, 2]) {
  const log = await run(scale);
  console.log(`--- ${scale * 100}%\n${log}`);
  ok &&= log.includes('errors=[]') && !log.includes('error=') && log.includes('05-orb-sent');
}
console.log(ok ? 'agent-ui-shots: ok' : 'agent-ui-shots: NG');
process.exit(ok ? 0 : 1);
