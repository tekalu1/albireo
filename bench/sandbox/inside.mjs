// Windows Sandbox の中で動く側（bench/sandbox/sandbox.mjs が LogonCommand で起こす）。
//   probe : 電卓・ペイント・メモ帳があるか、管理者か、網の様子を C:\bench\out\done.json に書いて終わる
//   run   : 鍵を PC の側から 1 回だけ受け取り（ファイルに書かない）、出した版を入れて run.mjs を回し、結果を C:\bench\out に書いて終わる
// 終わったらサンドボックスの Windows を落とす（中身はすべて消える）。
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, writeFileSync, readdirSync, mkdirSync, cpSync } from 'node:fs';
import { createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';

const OUT = 'C:\\bench\\out';
const SRC = 'C:\\bench\\src';
const WORK = 'C:\\work';
const cmd = process.argv[2];
const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const version = arg('version');
const ps = (c) => { try { return execFileSync('powershell.exe', ['-NoProfile', '-Command', c], { encoding: 'utf8', timeout: 120_000 }).trim(); } catch (e) { return `ERR ${String(e.message).split('\n')[0]}`; } };
const finish = (data) => {
  writeFileSync(join(OUT, 'done.json'), JSON.stringify(data, null, 1));
  if (!process.argv.includes('--stay')) { try { execFileSync('shutdown.exe', ['/s', '/t', '15']); } catch { /* 落とせなければ人が閉じる */ } }
};

const ip = () => Object.values(networkInterfaces()).flat().find((x) => x && x.family === 'IPv4' && !x.internal)?.address;

if (cmd === 'probe') {
  finish({
    admin: ps('([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)'),
    apps: ps("Get-AppxPackage | Where-Object { $_.Name -match 'Calculator|Paint|Notepad' } | ForEach-Object { $_.Name } | Sort-Object | Out-String"),
    exes: { notepad: existsSync('C:\\Windows\\System32\\notepad.exe') || existsSync('C:\\Windows\\notepad.exe'), mspaint: existsSync('C:\\Windows\\System32\\mspaint.exe'), calc: existsSync('C:\\Windows\\System32\\calc.exe') },
    browsers: { edge: existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'), chrome: existsSync('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe') },
    documents: ps("[Environment]::GetFolderPath('MyDocuments')").replace(/Users\\[^\\]+/i, 'Users\\<user>'),
    ip: ip() ? 'yes' : 'no',
    node: process.version,
    screen: ps('Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Size.ToString()'),
    culture: ps('(Get-Culture).Name'),
  });
} else if (cmd === 'run') {
  const key = await receiveKey();
  mkdirSync(join(WORK, 'dl', version), { recursive: true });
  const setup = readdirSync('C:\\bench\\dl').find((n) => /^Albireo-.*-win-x64\.exe$/.test(n));
  cpSync(join('C:\\bench\\dl', setup), join(WORK, 'dl', version, setup));
  const appDir = join(WORK, 'app', version);
  execFileSync(join(WORK, 'dl', version, setup), ['/S', '/currentuser', `/D=${appDir}`], { stdio: 'inherit', timeout: 10 * 60_000 });
  const args = [join(SRC, 'run.mjs'), '--version', version, '--exe', join(appDir, 'Albireo.exe'), '--work', WORK, '--models', 'pleiad-fireworks',
    '--mode', 'sandbox', '--reps', arg('reps', '3'), '--tasks', arg('tasks', 'all'), '--out', join(OUT, `${version}.jsonl`)];
  const code = await new Promise((resolve) => {
    const p = spawn(process.execPath, args, { stdio: 'inherit', env: { ...process.env, FIREWORKS_API_KEY: key, NODE_OPTIONS: '' } });
    p.on('exit', resolve);
  });
  finish({ code });
} else {
  finish({ error: 'unknown command' });
}

/** PC の側からの鍵を 1 回だけ受ける。待ち受けの口はこのときだけ開け、受けたら閉じる */
async function receiveKey() {
  ps("New-NetFirewallRule -DisplayName 'albireo-bench-key' -Direction Inbound -Protocol TCP -LocalPort 47613 -Action Allow | Out-Null");
  const key = await new Promise((resolve) => {
    const server = createServer((s) => {
      let buf = '';
      s.on('data', (d) => { buf += d; });
      s.on('end', () => { const k = buf.trim(); if (k) { server.close(); resolve(k); } });
    });
    server.listen(47613, '0.0.0.0', () => writeFileSync(join(OUT, 'ready.json'), JSON.stringify({ ip: ip(), port: 47613 })));
  });
  ps("Remove-NetFirewallRule -DisplayName 'albireo-bench-key'");
  return key;
}
