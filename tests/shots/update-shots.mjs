// 更新の画面写し：build した Albireo を画面に出さない形で起動し、更新の知らせの各状態を capturePage で撮る。
//   node tests/shots/update-shots.mjs  → docs/shots/update/panel/*.png（パネルの見出し）と docs/shots/update/settings/*.png（設定の行）
// - パネル：ALBIREO_UPDATE_SHOTS（main-window.ts の SMOKE で不透明度 0・入力は下へ通す）。update:state を流して作る。
// - 設定：ALBIREO_SHOT_DIR ＋ ALBIREO_SHOT_ONLY=set-up-（?state=root&up=… の見本。見えない窓）。
// 別の設定で動くよう、userData は temporary/update-shots-user に分ける（本物のキー・設定に触らない）。
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import electron from 'electron';

const out = resolve('docs/shots/update');
const panel = resolve(out, 'panel');
const settings = resolve(out, 'settings');
rmSync(out, { recursive: true, force: true });
mkdirSync(panel, { recursive: true });
mkdirSync(settings, { recursive: true });
const user = resolve('temporary/update-shots-user');

function run(env, logFile, timeoutMs) {
  return new Promise((ok) => {
    rmSync(user, { recursive: true, force: true });
    const p = spawn(electron, ['.', `--user-data-dir=${user}`], { stdio: 'inherit', env: { ...process.env, ...env } });
    const timer = setTimeout(() => { p.kill(); console.error('update-shots: timeout', logFile); ok({ code: 1, log: '' }); }, timeoutMs);
    p.on('exit', (code) => {
      clearTimeout(timer);
      let log = '';
      try { log = readFileSync(logFile, 'utf8'); } catch { /* 書かれなかった */ }
      ok({ code: code ?? 1, log });
    });
  });
}

const a = await run({ ALBIREO_UPDATE_SHOTS: panel }, resolve(panel, 'shots.txt'), 180_000);
console.log('--- panel\n' + a.log);
const b = await run({ ALBIREO_SHOT_DIR: settings, ALBIREO_SHOT_ONLY: 'set-up-' }, resolve(settings, 'shots.txt'), 180_000);
console.log('--- settings\n' + b.log);
const ok = a.log.includes('errors=[]') && !/error=|NG/.test(a.log + b.log) && a.log.includes('dark-panel-ready') && b.log.includes('set-up-ready');
console.log(ok ? 'update-shots: ok' : 'update-shots: NG');
process.exit(ok ? 0 : 1);
