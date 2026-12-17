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
  // 窓の数え方・確かめ方は wins.ps1（窓のハンドル単位。Windows 11 のメモ帳は 1 つのプロセスに窓が複数あり、
  // プロセス単位だと人の窓を掴むので、試験が起こした窓のハンドルだけを読む・書く・閉じる）。件数と真偽だけを出す
  const WP = join(ROOT, 'tests', 'e2e', 'wins.ps1');
  const WS = (args) => (spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', WP, ...args], { encoding: 'utf8', timeout: 45_000, windowsHide: true }).stdout || '').trim();
  const list = (cls) => new Set(WS(['-List']).split(/\r?\n/).filter((l) => l.split('|')[1] === cls).map((l) => l.split('|')[0]));
  let npHwnd = '', others = [];
  // 試験の窓 = 試験開始前から無かったメモ帳の窓（AI が computer_open で別に開いた窓も含む）。人の窓（others）は含めない
  const mine = () => [...list('Notepad')].filter((h) => !others.includes(h));
  const mineHas = (needle) => mine().some((h) => /HAS:Y/.test(WS(['-Has', '-Hwnd', h, '-Needle', needle])));
  const A = 'albireo-g-line-1', B = 'albireo-g-line-2';
  await f.step('メモ帳（試験用に自分で起こす・窓のハンドルを控える）', async () => {
    const before = list('Notepad');
    spawn('C:\\Windows\\System32\\notepad.exe', [], { stdio: 'ignore', detached: true }).unref();
    for (let i = 0; i < 40 && !npHwnd; i++) { await sleep(250); npHwnd = [...list('Notepad')].find((h) => !before.has(h)) ?? ''; }
    if (!npHwnd) throw new Error('メモ帳の新しい窓が見つからない');
    await sleep(800);
    others = [...before];
    return `人の窓 ${before.size} 枚は触らない／試験の窓を 1 枚控えた`;
  });
  if (npHwnd) {
    await f.step(`メモ帳に「${A}」と入れさせる（1 行目）`, async () => {
      const q = await ask(main, `メモ帳に「${A}」とだけ入力してください。`, { timeout: 120_000 });
      await sleep(800);
      await f.shot(main, '41-notepad-line1');
      const c = `試験の窓 ${mine().length} 枚のうち入った=${mineHas(A) ? 'はい' : 'いいえ'}`;
      if (!mineHas(A)) throw new Error(`1 行目が入らない: ${c} / 道具: ${q.tools.join(', ')} / 返事: ${(q.text ?? q.error ?? '').slice(0, 100)}`);
      return `入った（${c}）／道具: ${q.tools.join(' → ')}／${(q.ms / 1000).toFixed(1)} 秒`;
    });
    await f.step(`改行して 2 行目「${B}」を足させる（1 行目が残る）`, async () => {
      const q = await ask(main, `続けて、メモ帳の次の行（改行して）に「${B}」と入力してください。1 行目は消さないでください。`, { timeout: 120_000 });
      await sleep(800);
      await f.shot(main, '42-notepad-line2');
      const kept = mineHas(A), added = mineHas(B);
      if (!kept || !added) throw new Error(`1 行目=${kept ? '残る' : '消えた'}／2 行目=${added ? '入った' : '入らない'}／道具: ${q.tools.join(', ')}／返事: ${(q.text ?? q.error ?? '').slice(0, 100)}`);
      const said = (q.text ?? '').includes(B);
      return `1 行目=残る／2 行目=入った／返事が実際どおり=${said ? 'はい' : 'B を含まない'}／道具: ${q.tools.join(' → ')}／${(q.ms / 1000).toFixed(1)} 秒`;
    });
    await f.step('後片付け：試験の窓の文字を空にして、その窓だけを閉じる', async () => {
      // 人の窓に試験の文字が入っていないこと（真偽だけ見る）
      const polluted = others.filter((h) => /HAS:Y/.test(WS(['-Has', '-Hwnd', h, '-Needle', 'albireo-g-line'])));
      if (polluted.length) throw new Error(`人の窓 ${polluted.length} 枚に試験の文字が入った`);
      const ms = mine();
      let cleared = 0;
      for (const h of ms) cleared += Number((WS(['-Clear', '-Hwnd', h, '-Needle', 'albireo-g-line']).match(/CLEARED:(\d+)/) ?? [0, 0])[1]);
      if (ms.length) WS(['-Close', '-Hwnds', ms.join(',')]);
      await sleep(1500);
      const left = mine().length;
      if (left) throw new Error(`閉じられない窓が ${left} 枚（空にした ${cleared}）`);
      return `試験の窓 ${ms.length} 枚（文字を空にした ${cleared}）を閉じた`;
    });
  }
  // 普段のデスクトップ（窓が多い）のまま「開いて」と頼み、窓が実際に増えることまで見る。増えた窓だけを閉じる（人の窓には触れない）。
  const opens = [
    { cls: 'CabinetWClass', label: 'エクスプローラー', ask: 'エクスプローラーを開いてください。' },
    { cls: 'Notepad', label: 'メモ帳', ask: 'メモ帳を開いてください。' },
  ];
  for (const o of opens) {
    await f.step(`「${o.label}を開いて」で窓が実際に増える（普段のデスクトップのまま）`, async () => {
      const before = list(o.cls);
      const total0 = Number((WS(['-Total']).match(/\d+/) ?? [0])[0]);
      const q = await ask(main, o.ask, { timeout: 120_000 });
      await sleep(2500);
      await f.shot(main, `43-open-${o.cls}`);
      const after = list(o.cls);
      const added = [...after].filter((h) => !before.has(h));
      const total1 = Number((WS(['-Total']).match(/\d+/) ?? [0])[0]);
      const closed = added.length ? (WS(['-Close', '-Hwnds', added.join(',')]).match(/CLOSED:(\d+)/) ?? [])[1] : '0';
      await sleep(1500);
      const remain = [...list(o.cls)].filter((h) => !before.has(h)).length;
      const info = `${o.label}の窓 ${before.size}→${after.size}（増えた ${added.length}）／窓の総数 ${total0}→${total1}／閉じた ${closed}・残り ${remain}／道具: ${q.tools.join(' → ') || 'なし'}／${(q.ms / 1000).toFixed(1)} 秒`;
      if (q.error) throw new Error(`error: ${q.error}（${info}）`);
      if (added.length < 1) throw new Error(`窓が増えない: ${info}／返事: ${(q.text ?? '').slice(0, 100)}`);
      return info;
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
