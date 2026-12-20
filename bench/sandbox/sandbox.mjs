// 使い捨ての Windows Sandbox の中でベンチマークを回す（PC の側で走らせる）。
//   node bench/sandbox/sandbox.mjs probe                      : サンドボックスの中に電卓・ペイント・メモ帳があるかなどを見る
//   bash bench/op.sh node bench/sandbox/sandbox.mjs run --version 0.1.21 [--reps 3] [--tasks …]
//
// しくみ：
// - 読むだけのフォルダー：node（この PC の node.exe のあるフォルダー）・bench（このリポジトリの bench）・インストーラー（~/albireo-bench-work/dl/<版>）
// - 書けるフォルダー：~/albireo-bench-work/sandbox-out/<時刻>（結果と記録）
// - 鍵はファイルに書かない。サンドボックスの中の inside.mjs が待ち受けを開いて、その場所（内側の仮想の網の IP と口）を書けるフォルダーに出す。
//   PC の側がそこへつないで鍵を 1 回だけ送る（PC の内側の仮想の網だけを通る）。サンドボックスは終わると消える。
// - Claude Code はサンドボックスにログインが無いので、ここでは Pleiad Agent · Fireworks だけを回す。
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { homedir, networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const BENCH = join(HERE, '..');
const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const cmd = process.argv[2];
const work = arg('work', join(homedir(), 'albireo-bench-work'));
const version = arg('version', '');
const EXE = 'C:\\Windows\\System32\\WindowsSandbox.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let started = false;

if (!['probe', 'run'].includes(cmd)) { console.error('使い方: sandbox.mjs probe | run --version <版>'); process.exit(2); }
if (!existsSync(EXE)) { console.error('Windows Sandbox が無い（機能の有効化と再起動が要る）'); process.exit(2); }
if (cmd === 'run' && !version) { console.error('--version が要る'); process.exit(2); }
if (cmd === 'run' && !process.env.FIREWORKS_API_KEY) { console.error('FIREWORKS_API_KEY が無い（bench/op.sh を通す）'); process.exit(2); }

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const out = join(work, 'sandbox-out', stamp);
mkdirSync(out, { recursive: true });
const dl = join(work, 'dl', version || 'none');
mkdirSync(dl, { recursive: true });
if (cmd === 'run' && !readdirSync(dl).some((n) => /^Albireo-.*-win-x64\.exe$/.test(n))) {
  execFileSync(process.execPath, [join(BENCH, 'prepare.mjs'), '--version', version, '--work', work], { stdio: 'inherit' });
}

const map = (host, box, ro) => `<MappedFolder><HostFolder>${host}</HostFolder><SandboxFolder>${box}</SandboxFolder><ReadOnly>${ro}</ReadOnly></MappedFolder>`;
const insideArgs = [cmd, '--version', version || 'none', '--reps', arg('reps', '3'), '--tasks', arg('tasks', 'all')];
const logon = `cmd /c C:\\bench\\node\\node.exe C:\\bench\\src\\sandbox\\inside.mjs ${insideArgs.join(' ')} &gt; C:\\bench\\out\\inside.log 2&gt;&amp;1`;
// vGPU は切る：12/20 の夕方から、仮想の GPU を使う起動では画面の接続が切れて（「接続が失われました」）中のログオンまで進まなくなった。
// 共有フォルダーも始まりのコマンドも無い素の Sandbox でも同じで、vGPU を切ると 1 分ほどでログオンする（頼みは Edge で読むのとファイルの操作だけなので、GPU は要らない）
const wsb = `<Configuration>
  <vGPU>Disable</vGPU>
  <Networking>Enable</Networking>
  <ClipboardRedirection>Disable</ClipboardRedirection>
  <PrinterRedirection>Disable</PrinterRedirection>
  <AudioInput>Disable</AudioInput>
  <VideoInput>Disable</VideoInput>
  <MemoryInMB>8192</MemoryInMB>
  <MappedFolders>
    ${map(dirname(process.execPath), 'C:\\bench\\node', 'true')}
    ${map(BENCH, 'C:\\bench\\src', 'true')}
    ${map(dl, 'C:\\bench\\dl', 'true')}
    ${map(out, 'C:\\bench\\out', 'false')}
  </MappedFolders>
  <LogonCommand><Command>${logon}</Command></LogonCommand>
</Configuration>`;
const wsbFile = join(out, 'bench.wsb');
writeFileSync(wsbFile, wsb);

// Windows Sandbox は同時に 1 つだけ。前のが残っていれば（落ちた後の「接続が失われました」の窓も含む）始めない
if (sandboxProcs().length) fail('Windows Sandbox がもう動いている（前の回の窓が残っていれば閉じる）');
const waitFile = async (f, ms) => {
  const t = Date.now();
  while (!existsSync(f)) { if (Date.now() - t > ms) return false; await sleep(2000); }
  await sleep(500);
  return true;
};

// 起動しても、画面の接続が切れて（「接続が失われました。再接続しますか?」）中のログオンが進まないことがある。
// 中の inside.log が 4 分で出てこなければ、落として起こし直す（3 回まで）
for (let attempt = 1; ; attempt++) {
  console.log(`starting Windows Sandbox (${cmd}, try ${attempt})`);
  spawn(EXE, [wsbFile], { detached: true, stdio: 'ignore' }).unref();
  started = true;
  if (await waitFile(join(out, 'inside.log'), 4 * 60_000)) break;
  console.log('the sandbox did not log on; restarting it');
  killSandbox();
  for (let i = 0; i < 30 && sandboxProcs().length; i++) await sleep(2000);
  await sleep(10_000);
  if (attempt >= 3) fail('Windows Sandbox が 3 回とも中のログオンまで進まない');
}

if (cmd === 'run') {
  // 中の待ち受けの場所が出たら、PC の内側の仮想の網の上にあるかを確かめてから鍵を送る
  if (!await waitFile(join(out, 'ready.json'), 15 * 60_000)) fail('サンドボックスの中の準備が 15 分で終わらない（inside.log を見る）');
  const { ip, port } = JSON.parse(readFileSync(join(out, 'ready.json'), 'utf8'));
  if (!onLocalVirtualNet(ip)) fail('待ち受けの IP が PC の仮想の網に無い');
  await new Promise((resolve, reject) => {
    const s = connect({ host: ip, port }, () => s.end(process.env.FIREWORKS_API_KEY + '\n'));
    s.on('close', resolve); s.on('error', reject);
  });
  console.log('key handed over; running in the sandbox');
}
const ok = await waitFile(join(out, 'done.json'), (cmd === 'run' ? 6 * 60 : 20) * 60_000);
if (!ok) fail('サンドボックスの中の作業が終わらない（inside.log を見る）');
const done = JSON.parse(readFileSync(join(out, 'done.json'), 'utf8'));
console.log(JSON.stringify(done, null, 1));
if (cmd === 'run') {
  const res = join(out, `${version}.jsonl`);
  if (existsSync(res)) {
    const dest = join(BENCH, 'results', `${version}.jsonl`);
    mkdirSync(dirname(dest), { recursive: true });
    appendFileSync(dest, readFileSync(res, 'utf8'));
    console.log(`appended ${readFileSync(res, 'utf8').split('\n').filter(Boolean).length} rows to bench/results/${version}.jsonl`);
  }
}
rmSync(wsbFile, { force: true });
await closeSandbox();

/** 中の Windows が落ちるのを待ち、残った窓（「接続が失われました。再接続しますか?」）を閉じる */
async function closeSandbox() {
  for (let i = 0; i < 30 && sandboxProcs().some((p) => /vmmemWindowsSandbox/i.test(p)); i++) await sleep(2000);
  killSandbox();
}

/** 自分が起こしたサンドボックスの窓を閉じる（窓が閉じると中の Windows も消える） */
function killSandbox() {
  for (const name of ['WindowsSandboxRemoteSession.exe', 'WindowsSandboxClient.exe', 'WindowsSandbox.exe']) {
    try { execFileSync('taskkill.exe', ['/IM', name, '/F'], { stdio: 'ignore' }); } catch { /* 無い */ }
  }
}

function sandboxProcs() {
  const list = execFileSync('tasklist.exe', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' });
  return list.split('\n').map((l) => l.split('","')[0].replace(/^"/, '')).filter((n) => /^(WindowsSandbox(RemoteSession|Client)?\.exe|vmmemWindowsSandbox)$/i.test(n));
}

function onLocalVirtualNet(ip) {
  const [a, b, c] = ip.split('.').map(Number);
  for (const [name, addrs] of Object.entries(networkInterfaces())) {
    if (!/vEthernet/i.test(name)) continue;
    for (const x of addrs ?? []) {
      if (x.family !== 'IPv4') continue;
      const mask = x.netmask.split('.').map(Number), me = x.address.split('.').map(Number);
      const them = [a, b, c, Number(ip.split('.')[3])];
      if (me.every((v, i) => (v & mask[i]) === (them[i] & mask[i]))) return true;
    }
  }
  return false;
}
function fail(msg) {
  console.error(msg);
  // 自分が起こしたサンドボックスなら落とす（始める前の失敗では何もしない）
  if (started) killSandbox();
  process.exit(1);
}
