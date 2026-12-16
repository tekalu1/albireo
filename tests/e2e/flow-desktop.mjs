// e2e 4: デスクトップのアプリ（マウスを動かさず UI Automation で直接押す）。
// 前面を奪わない小さな WinForms（tests/e2e/target-app.ps1）をほぼ透明にして出し、文字で「ボタンを押して」と頼む。
//   op run --env-file=<op 参照だけのファイル> -- node tests/e2e/flow-desktop.mjs [exe のパス]
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { Flow, bootstrap, ask, sleep, writeJson, ROOT } from './lib.mjs';

const exe = process.argv[2];
const key = process.env.ALBIREO_E2E_KEY;
const f = new Flow('desktop', 'デスクトップのアプリを UI Automation で押す', join(ROOT, 'docs', 'shots', 'G'));
if (!key) { console.error('ALBIREO_E2E_KEY が無い'); process.exit(2); }

const tmp = join(ROOT, 'temporary', 'e2e-desktop');
mkdirSync(tmp, { recursive: true });
const state = join(tmp, 'state.txt');
for (const s of ['', '.text', '.ready']) rmSync(state + s, { force: true });
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8').trim() : '');

let app, main, target;
try {
  await f.step('対象のアプリ（ほぼ透明・前面を奪わない）を起動する', async () => {
    target = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(ROOT, 'tests', 'e2e', 'target-app.ps1'), '-StateFile', state], { stdio: 'ignore', windowsHide: true });
    const t = Date.now();
    while (!existsSync(state + '.ready') && Date.now() - t < 45_000) await sleep(200);
    if (!existsSync(state + '.ready')) throw new Error('対象のアプリが起動しない');
  });
  await f.step('本体を起動してパネルを開く', async () => {
    ({ app, main } = await bootstrap({ exe, userData: join(ROOT, 'temporary', 'e2e-desktop-user'), key }));
    await main.click('[data-orb]'); await main.waitForSelector('.panel input', { state: 'visible' }); await sleep(600);
  });
  let r;
  await f.step('「AlbireoE2ETarget の Press me ボタンを押して」で computer_* が呼ばれる', async () => {
    r = await ask(main, 'デスクトップのアプリ「AlbireoE2ETarget」の窓にある「Press me」ボタンを押してください。窓の一覧→要素の一覧→番号で押す、の順で。', { timeout: 120_000 });
    await f.shot(main, '40-desktop-reply');
    if (r.error) throw new Error(`error: ${r.error}`);
    if (r.timeout) throw new Error('120 秒で終わらない');
    if (!r.tools.some((n) => n.includes('computer_'))) throw new Error(`computer_* が呼ばれない（呼ばれた道具: ${r.tools.join(', ') || 'なし'}／返事: ${r.text.slice(0, 80)}）`);
    return `道具: ${r.tools.join(' → ')} / ${r.ms}ms`;
  });
  await f.step('ボタンが実際に押された（状態ファイルに CLICKED）', async () => {
    await sleep(500);
    if (read(state) !== 'CLICKED') throw new Error(`状態: "${read(state)}"（返事: ${(r?.text ?? '').slice(0, 100)}）`);
  });
  await f.step('入力欄に文字を入れさせる（computer_type）', async () => {
    const q = await ask(main, 'アプリ「AlbireoE2ETarget」の入力欄（Input box）に hello-e2e と入れてください。', { timeout: 120_000 });
    await sleep(500);
    if (!read(state + '.text').includes('hello-e2e')) throw new Error(`入力欄: "${read(state + '.text')}" / 道具: ${q.tools.join(', ')} / 返事: ${q.text.slice(0, 100)}`);
    return `道具: ${q.tools.join(' → ')}`;
  });
} catch (e) {
  f.steps.push({ name: '想定外の中断', ok: false, ms: 0, detail: String(e?.message ?? e).slice(0, 300) });
} finally {
  try { await app?.close(); } catch { /* 呼び元で掃除 */ }
  try { target?.kill(); } catch { /* 対象のアプリ */ }
  spawn('powershell.exe', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*target-app.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"], { stdio: 'ignore', windowsHide: true });
}
writeJson(join(ROOT, 'docs', 'verify', 'results', 'desktop.json'), f.toJSON());
console.log(f.ok ? 'PASS desktop' : 'FAIL desktop');
process.exit(f.ok ? 0 : 1);
