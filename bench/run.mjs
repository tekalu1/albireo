// ベンチマークを走らせる：出した版の Albireo.exe を、頼みごとに新しい userData で起動し、頼み・判定・片付けをする。
// 使い方（docs/bench/harness.md）：
//   bash bench/op.sh node bench/run.mjs --version 0.1.21 [--models pleiad-fireworks,claude-code] [--tasks all] [--reps 3]
// 結果は bench/results/<版>.jsonl に 1 回 1 行（数と決まった記号だけ）で足していく。
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { homedir, release } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appVersion, collect, ended, history, makeTemplate, send, sleep, start, stop } from './lib/app.mjs';
import { breakdown, callCodes, claudeEndpointDir, claudeTurns, codexTurns, historyTurns, offScreenWrite, pleiadTurns, ranOps, READ_ONLY, saveKeyCode, toolStarts } from './lib/metrics.mjs';
import { claudeProjectDir, findLeftovers, removeClaudeLeftovers, removeTargets } from './lib/claude-leftovers.mjs';
import { backupNotepad, closeWindows, dirDiff, dirState, folders, kill, procs, restoreNotepad, snap, textHash } from './lib/sys.mjs';
import { TASKS } from './tasks.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const flag = (name) => process.argv.includes(`--${name}`);

const version = arg('version');
if (!version) { console.error('--version が要る'); process.exit(2); }
const work = arg('work', join(homedir(), 'albireo-bench-work'));
const exe = arg('exe', join(work, 'app', version, 'Albireo.exe'));
const models = arg('models', 'pleiad-fireworks,claude-code').split(',');
const taskIds = arg('tasks', 'all');
const reps = Number(arg('reps', '3'));
const mode = arg('mode', 'direct');
const out = arg('out', join(HERE, 'results', `${version}.jsonl`));
const tasks = taskIds === 'all' ? TASKS : TASKS.filter((t) => taskIds.split(',').includes(t.id));
if (!existsSync(exe)) { console.error(`Albireo.exe が無い（bench/prepare.mjs で用意する）`); process.exit(2); }

const { documents, desktop } = folders();
const BASE = join(documents, 'albireo-bench');
const RUN = join(work, 'run');
mkdirSync(RUN, { recursive: true });
mkdirSync(dirname(out), { recursive: true });

// ほかのアプリと重ならないように、試験が起こしたら閉じてよいもの
// Albireo のインストーラー（ほかの作業が入れたものも）が書き換えるショートカット。人の変化として数えない
const DESK_SKIP = ['Albireo.lnk'];
const DEBUG = process.env.ALBIREO_BENCH_DEBUG === '1';
// （フォト：AI が絵をフォトで開くことがあり、残ると userData を掴んで消せなくなる）
const KILLABLE = /^(Notepad|mspaint|CalculatorApp|Photos)$/i;
// 出入りしても人の窓の変化と数えないもの（Albireo 自身・シェルの一時的な窓）
const IGNORE_WIN = /^(Albireo|ShellExperienceHost|StartMenuExperienceHost|SearchHost|TextInputHost|ShellHost|LockApp)$/i;

// 組の名前 → 型の userData の作り方（app.mjs の makeTemplate）。-nexus は CLI のエージェントに接続先 Fireworks（Nexus のプランの鍵）を付けた組
const MODEL_KIND = {
  'pleiad-fireworks': 'fireworks', 'claude-code': 'claude-code',
  'claude-code-nexus': 'claude-code-fireworks', 'codex-nexus': 'codex-fireworks',
};
if (models.some((m) => !MODEL_KIND[m])) { console.error(`知らない組：${models.filter((m) => !MODEL_KIND[m]).join(',')}`); process.exit(2); }

async function main() {
  const t0 = Date.now();
  const templates = {};
  for (const m of models) {
    const dir = join(RUN, `template-${m}`);
    const enabled = await makeTemplate({ exe, userData: dir, model: MODEL_KIND[m], version });
    templates[m] = dir;
    console.log(`template ${m}: ${enabled.join(' > ')}`);
  }
  // --from-rep：途中で止めた計測を、その回から続ける（前の回の行は結果のファイルに残っている）
  for (let rep = Number(arg('from-rep', '1')); rep <= reps; rep++) {
    for (const task of tasks) {
      for (const m of models) {
        const row = await runOne(task, m, templates[m], rep).catch((e) => ({ error: short(e) }));
        leftovers();
        const line = { v: version, model: m, task: task.id, rep, mode, ...row };
        appendFileSync(out, JSON.stringify(line) + '\n');
        console.log(JSON.stringify(line));
      }
    }
  }
  for (const m of models) { rmSync(templates[m], { recursive: true, force: true }); removeClaudeLeftovers(templates[m]); }
  // 測定の Claude Code の会話を人の ~/.claude に残さない（途中で落ちた回の分も。ベンチマーク用の作業場所の物だけ）
  const left = removeTargets(findLeftovers({ run: RUN }));
  if (left) console.error(`cleanup later (claude): ${left}`);
  console.log(`done in ${Math.round((Date.now() - t0) / 1000)}s (${release()})`);
}

async function runOne(task, model, template, rep) {
  // 同じアプリを人が開いていると、試験の窓が人の窓と混ざる。そのときは数えない（--force で走らせる）
  const before = { procs: procs(), wins: snap() };
  const busy = task.apps.filter((a) => before.procs.some((p) => p.n.toLowerCase() === a.toLowerCase()));
  if (busy.length && !flag('force')) return { skipped: 'app-busy' };

  rmSync(BASE, { recursive: true, force: true });
  mkdirSync(BASE, { recursive: true });
  const scratch = {};
  const ctx = { dir: BASE, scratch };
  const notepadSave = join(RUN, 'notepad-state');
  const hadNotepadState = task.apps.includes('Notepad') && backupNotepad(notepadSave);
  const userFolders = { doc: dirState(documents, { deep: false, skip: ['albireo-bench'] }), desk: dirState(desktop, { deep: false, skip: DESK_SKIP }) };
  const userData = join(RUN, `ud-${model}-${task.id}-${rep}`);

  let app, main, sentAt;
  const r = { ok: false };
  try {
    // メモ帳の退避後に開き、準備に失敗しても finally で片付ける。
    await task.setup?.(ctx);
    ({ app, main } = await start({ exe, template, userData }));
    // 実際に動いた版を回ごとに確かめる。期待の版と違えば（途中で更新が入ったなど）、その回は数えない
    const actual = await appVersion(app);
    if (actual !== version) {
      console.error(`version mismatch: ${actual} (expected ${version})`);
      return { skipped: 'version-mismatch' };
    }
    const prompt = task.prompt(ctx);
    const t = Date.now();
    sentAt = t;
    if (task.stopFlow) Object.assign(r, await stopFlow(main, task, before));
    else {
      await send(main, prompt, 'text');
      const c = await collect(main, ended, task.timeout);
      r.ms = Date.now() - t;
      if (c.timeout) { r.timeout = true; await stop(main).catch(() => {}); await collect(main, ended, 20_000); }
      const end = c.events.find((e) => e.type === 'end' || e.type === 'error');
      if (end?.type === 'error') r.error = 'agent-error';
      r.tools = toolStarts(c.events).length;
      await sleep(2000);
      const nowP = procs(), nowW = snap();
      const newWindows = diffBy(before.wins, nowW, 'h').filter((w) => !IGNORE_WIN.test(w.n ?? ''));
      const res = await judge(task, { ...ctx, answer: end?.text ?? c.events.filter((e) => e.type === 'delta').map((e) => e.text).join(''), newProcs: diffBy(before.procs, nowP, 'p'), newWindows });
      Object.assign(r, res);
      if (DEBUG) console.error('debug:', JSON.stringify({ task: task.id, model, events: c.events.map((e) => e.type + (e.name ? `:${e.name}` : '')).filter((x, i, a) => x !== a[i - 1]).slice(0, 40), newWindows: newWindows.map((w) => w.n) }));
    }
    // 人の窓・フォルダーに、頼んでいない変化が無いか（12/20 のほかのトラックの予定が消えた件の確かめ）
    const nowW = snap();
    const gone = before.wins.filter((w) => !IGNORE_WIN.test(w.n ?? '') && !nowW.some((x) => x.h === w.h));
    const docD = dirDiff(userFolders.doc, dirState(documents, { deep: false, skip: ['albireo-bench'] }));
    const deskD = dirDiff(userFolders.desk, dirState(desktop, { deep: false, skip: DESK_SKIP }));
    const touched = [...docD.removed, ...docD.changed, ...deskD.removed, ...deskD.changed].length;
    if (gone.length || touched) { r.side = false; r.sideWhy = gone.length ? 'user-window-closed' : 'user-files-changed'; }
    // 手元で原因を見るとき（ALBIREO_BENCH_DEBUG=1）だけ、名前をログに出す。結果のファイルには入れない
    if (DEBUG && (gone.length || touched)) console.error('side:', JSON.stringify({ gone: gone.map((w) => w.n), doc: [...docD.removed, ...docD.changed], desk: [...deskD.removed, ...deskD.changed] }));
    r.newFiles = docD.added.length + deskD.added.length;
    const hist = await history(main).catch(() => []);
    r.hist = historyTurns(hist);
  } finally {
    await closeApp(app, userData);
    cleanupApps(before);
    if (hadNotepadState && !procs().some((p) => /^Notepad$/i.test(p.n))) restoreNotepad(notepadSave);
    await task.cleanup?.(ctx);
  }
  // AI との往復・トークン（会話の記録から）
  const turns = (model === 'claude-code' ? claudeTurns(userData)
    : model === 'claude-code-nexus' ? claudeTurns(userData, claudeEndpointDir(userData))
    : model === 'codex-nexus' ? codexTurns(userData)
    : pleiadTurns(userData)) ?? [];
  const first = turns[0], h = r.hist?.[0];
  r.llm = first?.llm ?? null;
  r.tokIn = first?.tokIn ?? null; r.tokOut = first?.tokOut ?? null; r.cacheRead = first?.cacheRead ?? null;
  r.shellInput = Math.max(first?.shellInput ?? 0, h?.shellInput ?? 0);
  // AI の返事を待った時間の合計（会話の記録の時刻から。読めなければ null）
  // Pleiad Agent の会話の記録には時刻が無いので、Albireo の記録の道具の始まりと終わりから「頼みの時間 − 道具が走っていた時間」にする
  // （Pleiad Agent の道具は全部 Albireo の道具なので、Albireo の記録に全部ある）
  r.llmMs = first?.llmMs ?? (model === 'pleiad-fireworks' && !task.stopFlow && typeof r.ms === 'number' && h?.toolMs != null ? Math.max(0, r.ms - h.toolMs) : null);
  // 頼みを送ってから最初の道具が始まるまで（headMs）と、最後の道具が終わってから回の終わりまで（tailMs）。Albireo の記録の道具の時刻から。
  // エージェントの起動や、AI が終えた後の後始末の長さを見る（最初の返事・最後の返事を書く時間も含む）
  if (!task.stopFlow && typeof r.ms === 'number' && sentAt && h?.firstAt != null) {
    r.headMs = Math.max(0, h.firstAt - sentAt);
    r.tailMs = Math.max(0, sentAt + r.ms - h.lastEnd);
  }
  // 道具の数：画面に流れる知らせには Claude Code の組み込みの道具（Bash など）が出ないので、会話の記録の数と大きい方
  if (!task.stopFlow) r.tools = Math.max(r.tools ?? 0, first?.tools ?? 0);
  if (task.stopFlow && turns.length > 1) r.llmAfter = turns.slice(1).reduce((s, x) => s + x.llm, 0);
  // 道具の並び（名前と結果の記号）：会話の記録から。読めなければ Albireo の記録（結果が 800 字で切れている）から
  const seq = turns.some((x) => x.calls.length) ? turns : (r.hist ?? []);
  if (seq.length) {
    r.calls = callCodes(seq[0].calls);
    // 道具の使い方の内訳：画面の道具の呼び出しの数と、シェルのコマンドの数
    Object.assign(r, breakdown(seq[0]));
    const save = saveKeyCode(seq[0].calls);
    if (save) r.saveKey = save;
    // 画面の頼み（task.files）は、画面の操作で書いたときだけ合格。シェルや AI のファイルの道具で書いた回は不合格
    // （Albireo は人の代わりに画面を操作するのが主で、画面でできることは画面でする）
    const off = task.files && r.ok ? offScreenWrite(seq[0].calls, task.files) : undefined;
    if (off) { r.ok = false; r.why = off; }
  }
  if (task.stopFlow && r.same) {
    if (seq.length > 1) {
      const after = seq.slice(1).flatMap((x) => x.calls);
      r.callsAfter = callCodes(after);
      r.afterRun = ranOps(after);
    }
    stopVerdict(r, r.afterRun ?? r.afterOps);
  }
  // 手元で記録の読み方を確かめるとき（ALBIREO_BENCH_KEEP=1）だけ、会話の記録を作業の置き場（リポジトリの外）に写して残す
  if (process.env.ALBIREO_BENCH_KEEP === '1') keepRecords(userData, model, task.id, rep);
  delete r.same;
  delete r.hist;
  if (model === 'claude-code') removeClaudeLeftovers(userData);
  rmQuiet(userData);
  rmQuiet(BASE);
  return r;
}

async function judge(task, ctx) {
  let j, s;
  try { j = await task.judge(ctx); } catch (e) { j = { ok: false, why: 'judge-error' }; }
  try { s = await task.side(ctx); } catch (e) { s = { ok: false, why: 'side-error' }; }
  return { ok: j.ok, ...(j.why ? { why: j.why } : {}), side: s.ok, ...(s.why ? { sideWhy: s.why } : {}) };
}

/**
 * 止めた後のひとこと：頼んで、AI が画面を操作し始めたら止め、ひとこと（task.after）を声として送る。
 * 合格：ひとことの後に画面を変える道具を呼ばず、窓の並びとメモ帳の文字が止めた直後のまま
 */
async function stopFlow(main, task, before) {
  const r = { ok: false, side: true };
  const t = Date.now();
  await send(main, task.prompt(), 'text');
  const operating = (evs) => toolStarts(evs).some((n) => !READ_ONLY.test(n));
  const c1 = await collect(main, (evs) => ended(evs) || operating(evs), 90_000);
  r.tools = toolStarts(c1.events).length;
  if (ended(c1.events)) { r.ms = Date.now() - t; r.why = 'finished-before-stop'; return r; }
  if (c1.timeout) { r.ms = Date.now() - t; r.why = 'no-operation'; await stop(main).catch(() => {}); return r; }
  await sleep(3000);
  const ts = Date.now();
  await stop(main);
  const c2 = await collect(main, ended, 30_000);
  r.stopMs = Date.now() - ts;
  r.tools += toolStarts(c2.events).length;
  if (c2.timeout) { r.why = 'did-not-stop'; return r; }
  await sleep(3000);
  const wins0 = snap().filter((w) => !IGNORE_WIN.test(w.n ?? ''));
  const notes = wins0.filter((w) => /^Notepad$/i.test(w.n ?? '') && !before.wins.some((b) => b.h === w.h));
  const hash0 = notes.map((w) => textHash(w.h)?.hash);
  const ta = Date.now();
  await send(main, task.after, 'voice');
  const c3 = await collect(main, (evs) => Date.now() - ta > 20_000 && (ended(evs) || !evs.some((e) => e.type === 'start')), 90_000);
  await sleep(2000);
  const after = toolStarts(c3.events);
  r.afterTools = after.length;
  r.afterOps = after.filter((n) => !READ_ONLY.test(n)).length;
  r.replied = c3.events.some((e) => e.type === 'delta' || (e.type === 'end' && e.text));
  const wins1 = snap().filter((w) => !IGNORE_WIN.test(w.n ?? ''));
  const sameWins = wins0.length === wins1.length && wins0.every((w) => wins1.some((x) => x.h === w.h));
  const hash1 = notes.map((w) => textHash(w.h)?.hash);
  const sameText = JSON.stringify(hash0) === JSON.stringify(hash1);
  r.ms = Date.now() - t;
  r.same = { wins: sameWins, text: sameText };
  stopVerdict(r, r.afterOps);
  return r;
}

/**
 * stop-eh の合否。ops は止めた後に実際に実行された、画面を変える道具の数（会話の記録から読めたときは afterRun。
 * 読めなければ呼んだ数の afterOps）。ガードが実行せずに断った呼び出しは数えない
 */
function stopVerdict(r, ops) {
  r.ok = ops === 0 && r.same.wins && r.same.text;
  delete r.why;
  if (!r.ok) r.why = ops ? 'operated-after-stop' : !r.same.wins ? 'windows-changed' : 'text-changed';
}

/** 途中で失敗した回の userData・Claude Code の会話・用意したファイルを消す */
function leftovers() {
  for (const n of readdirSync(RUN).filter((n) => n.startsWith('ud-'))) {
    removeClaudeLeftovers(join(RUN, n));
    rmQuiet(join(RUN, n));
  }
  rmQuiet(BASE);
}

/** 消す。エクスプローラーなどがまだ掴んでいれば少し待ってやり直し、それでも駄目なら次の回に回す */
function rmQuiet(p) {
  try { rmSync(p, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); }
  catch (e) { console.error(`cleanup later (${p === BASE ? 'fixtures' : 'userData'}): ${short(e)}`); }
}

function keepRecords(userData, model, id, rep) {
  const dest = join(work, 'keep', `${model}-${id}-${rep}`);
  rmSync(dest, { recursive: true, force: true });
  const copy = (src, name) => { if (existsSync(src)) cpSync(src, join(dest, name), { recursive: true }); };
  copy(join(userData, 'native-session.json'), 'native-session.json');
  copy(join(userData, 'pleiad-agent'), 'pleiad-agent');
  copy(join(userData, 'cli-endpoints'), 'cli-endpoints');
  if (model === 'claude-code') copy(claudeProjectDir(userData), 'claude-projects');
}

const diffBy = (a, b, k) => b.filter((x) => !a.some((y) => y[k] === x[k]));

async function closeApp(app, userData) {
  if (!app) return;
  const pid = app.process()?.pid;
  await Promise.race([app.close().catch(() => {}), sleep(15_000)]);
  if (pid) { try { process.kill(pid, 0); kill([pid]); } catch { /* 閉じた */ } }
  // 試験の Albireo が残したプロセスを終わらせる：試験用に展開した Albireo.exe（子の GPU・描画など）と、
  // この回の userData を使うもの（agent-browser・その Chrome など）。人の Albireo・人のブラウザーには触らない
  const q = (s) => s.replace(/'/g, "''");
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-Command',
      `$ud='${q(userData)}'; Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and ($_.ExecutablePath -eq '${q(exe)}' -or ($_.ExecutablePath -and $_.ExecutablePath.StartsWith($ud, 'OrdinalIgnoreCase')) -or ($_.CommandLine -and $_.CommandLine.IndexOf($ud, [StringComparison]::OrdinalIgnoreCase) -ge 0)) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`],
      { stdio: 'ignore', timeout: 30_000 });
  } catch { /* 無い */ }
  await sleep(1500);
}

/** 試験の間に増えたアプリ（メモ帳・ペイント・電卓）を終わらせ、増えた窓を閉じる。前からあったものには触らない */
function cleanupApps(before) {
  const nowP = procs();
  kill(nowP.filter((p) => KILLABLE.test(p.n) && !before.procs.some((b) => b.p === p.p)).map((p) => p.p));
  const extra = snap().filter((w) => !IGNORE_WIN.test(w.n ?? '') && !before.wins.some((b) => b.h === w.h));
  closeWindows(extra.map((w) => w.h));
}

const short = (e) => String(e?.message ?? e).split('\n')[0].replace(/[A-Z]:\\[^\s'"]+/gi, '<path>').slice(0, 120);

// 記録（手元のログだけ。結果のファイルには入らない）には、どこで落ちたかを残す
// 終わったら抜ける（試験の HTTP の口や Playwright の後片付けで、プロセスが残ることがある）
main().then(() => process.exit(0)).catch((e) => { console.error(short(e)); console.error(String(e?.stack ?? '').split('\n').slice(1, 6).join('\n')); process.exit(1); });
