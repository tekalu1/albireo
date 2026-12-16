// e2e 4: デスクトップのアプリ（マウスを動かさず UI Automation で直接押す）。
// 前面を奪わない小さな WinForms（tests/e2e/target-app.ps1）をほぼ透明にして出し、文字で「ボタンを押して」と頼む。
//   op run --env-file=<op 参照だけのファイル> -- node tests/e2e/flow-desktop.mjs [exe のパス]
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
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
  // メモ帳：こちらで起こし、自分のタブだけを読む・書く（利用者のタブには触れない）。notepad.ps1 は件数と真偽だけを出す
  const NP = join(ROOT, 'tests', 'e2e', 'notepad.ps1');
  const PS = (args) => {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', NP, ...args], { encoding: 'utf8', timeout: 45_000, windowsHide: true });
    return (r.stdout || '').trim() || `PS_ERR:${String(r.error?.message ?? r.stderr ?? '').slice(0, 80)}`;
  };
  let npPid = 0;
  const A = 'albireo-g-line-1', B = 'albireo-g-line-2';
  await f.step('メモ帳（試験用に自分で起こす）と、自分のタブを用意する', async () => {
    const sp = PS(['-Spawn']);
    npPid = Number((sp.match(/PID:(\d+)/) ?? [])[1] ?? 0);
    if (!npPid) throw new Error(`メモ帳を起こせない: ${sp}`);
    PS(['-NewTab', '-ProcId', String(npPid)]);
    await sleep(500);
  });
  if (npPid) {
    await f.step(`メモ帳に「${A}」と入れさせる（1 行目）`, async () => {
      const q = await ask(main, `メモ帳に「${A}」とだけ入力してください。`, { timeout: 120_000 });
      await sleep(800);
      await f.shot(main, '41-notepad-line1');
      const c = PS(['-Check', '-ProcId', String(npPid), '-Needle', A]);
      if (!/has=Y/.test(c)) throw new Error(`1 行目が入らない: ${c} / 道具: ${q.tools.join(', ')} / 返事: ${(q.text ?? q.error ?? '').slice(0, 100)}`);
      return `入った（${c}）／道具: ${q.tools.join(' → ')}／${(q.ms / 1000).toFixed(1)} 秒`;
    });
    await f.step(`改行して 2 行目「${B}」を足させる（1 行目が残る）`, async () => {
      const q = await ask(main, `続けて、メモ帳の次の行（改行して）に「${B}」と入力してください。1 行目は消さないでください。`, { timeout: 120_000 });
      await sleep(800);
      await f.shot(main, '42-notepad-line2');
      const cA = PS(['-Check', '-ProcId', String(npPid), '-Needle', A]);
      const cB = PS(['-Check', '-ProcId', String(npPid), '-Needle', B]);
      const kept = /has=Y/.test(cA), added = /has=Y/.test(cB);
      if (!kept || !added) throw new Error(`1 行目=${kept ? '残る' : '消えた'}／2 行目=${added ? '入った' : '入らない'}／道具: ${q.tools.join(', ')}／返事: ${(q.text ?? q.error ?? '').slice(0, 100)}`);
      const said = (q.text ?? '').includes(B);
      return `1 行目=残る／2 行目=入った／返事が実際どおり=${said ? 'はい' : 'B を含まない'}／道具: ${q.tools.join(' → ')}／${(q.ms / 1000).toFixed(1)} 秒`;
    });
    await f.step('後片付け：自分のタブを閉じる', async () => {
      const out = [];
      for (let i = 0; i < 2; i++) { out.push(/CLOSED:1/.test(PS(['-CloseTab', '-ProcId', String(npPid)])) ? '閉じた' : '閉じられず'); await sleep(600); }
      return out.join('・');
    });
  }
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
