// 起動の煙試験：build した Albireo を起動し、星・メインの画面・返事を撮って終わる。
// 使い方：npm run build && npm run test:smoke  → docs/shots/smoke/ に 01-orb.png・02-composer.png・03-reply.png・smoke.txt
// 別の設定で動くよう、userData は temporary/smoke-user に分ける。
// 最後はトレイのメニューの「Albireo を終了」で終える。終わった後に、この起動のプロセスが残っていないかを見る（Windows）。
import { execFileSync, spawn } from 'node:child_process';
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

/** この起動の残り：親がこの起動の本体のもの（孤児も親の番号を持ち続ける）と、試験用の利用者データを指すもの */
function leftovers() {
  if (process.platform !== 'win32') return [];
  const script = `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.ParentProcessId -ne $PID } | Where-Object { $_.ParentProcessId -eq ${p.pid} -or ($_.CommandLine -and $_.CommandLine.Contains('${user.replace(/'/g, "''")}')) } | ForEach-Object { "$($_.ProcessId) $($_.Name)" }`;
  const text = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' });
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

const timer = setTimeout(() => { p.kill(); console.error('smoke: timeout'); process.exit(1); }, 120_000);
p.on('exit', () => {
  clearTimeout(timer);
  const log = readFileSync(resolve(out, 'smoke.txt'), 'utf8');
  console.log(log);
  setTimeout(() => {
    const left = leftovers();
    console.log(left.length ? `left=${left.join(', ')}` : 'left=none');
    const ok = log.includes('typed=true') && log.includes('canvas=true') && /caption=\S/.test(log)
      && log.includes('edge-ok=true') && log.includes('stale-reply=false') && log.includes('stale-reply-after=false')
      && log.includes('quit=menu') && !left.length;
    console.log(ok ? 'smoke: ok' : 'smoke: NG');
    process.exit(ok ? 0 : 1);
  }, 2000);
});
