// 新しい Release があれば、ベンチマークを回して結果の commit を作る（ルーティンが呼ぶ 1 本のコマンド）。
//   node bench/auto.mjs [--min-idle 30] [--reps 3] [--sandbox]
// 終わりに 1 行の JSON を出す：{"state":"no-new"|"postponed"|"committed"|"partial"|"failed", ...}
// partial：画面で直接の分は測って commit したが、Windows Sandbox の分が欠けた（why: sandbox-failed）
// push と PR は、呼んだ側（測定用の PC に立てた委譲の子）が、変わったのが結果の 2 つのファイルだけかを確かめてから行う（bench/routine-prompt.md）。
// 鍵は bench/op.sh を通して渡す（FIREWORKS_API_KEY が環境にあればそれ、無ければ 1Password の参照）。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkResults } from './lib/check-results.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const REPO = arg('repo', 'tekalu1/albireo');
const WT = arg('worktree', join(homedir(), 'work', 'albireo-bench-auto'));
const minIdle = Number(arg('min-idle', '30'));
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...opts }).trim();
/** 失敗しても困らない git（有るかどうかを見るだけ・前の残りを消すだけ）。エラーの文をログに出さない */
const gitQuiet = (...a) => sh('git', a, { cwd: HERE, stdio: ['ignore', 'pipe', 'ignore'] });
const done = (o) => { console.log(JSON.stringify(o)); process.exit(o.state === 'failed' ? 1 : 0); };

// 1. 最新の版
const latest = JSON.parse(sh('gh', ['release', 'list', '-R', REPO, '--exclude-drafts', '--exclude-pre-releases', '-L', '1', '--json', 'tagName']))[0]?.tagName;
if (!latest) done({ state: 'failed', why: 'no-release' });
const v = latest.replace(/^v/, '');

// 2. もう測った版か（main にあるか、結果の枝がもう出ているか）
const git = (...a) => sh('git', a, { cwd: HERE });
git('fetch', '-q', 'origin');
// 測るコードの元はいつも origin/main
const BASE = 'origin/main';
const onMain = (() => { try { gitQuiet('cat-file', '-e', `${BASE}:bench/results/${v}.jsonl`); return true; } catch { return false; } })();
const branch = `bench/results-${v}`;
const pushed = git('ls-remote', '--heads', 'origin', branch) !== '';
if (onMain || pushed) done({ state: 'no-new', version: v });

// 3. 人が使っていないか（最後の入力からの時間・同じアプリ）
const idle = Number(sh('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(HERE, 'lib', 'win.ps1'), '-Idle']));
if (idle < minIdle * 60) done({ state: 'postponed', why: 'user-active', version: v });
const busy = JSON.parse(sh('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(HERE, 'lib', 'win.ps1'), '-Procs']))
  .filter((p) => /^(Notepad|mspaint|CalculatorApp)$/i.test(p.n));
if (busy.length) done({ state: 'postponed', why: 'apps-open', version: v });

// 4. 作業用の worktree（origin/main から結果の枝）
if (existsSync(WT)) { try { gitQuiet('worktree', 'remove', '--force', WT); } catch { /* 前の残り */ } }
try { gitQuiet('branch', '-D', branch); } catch { /* 無い */ }
git('worktree', 'add', '-q', '-b', branch, WT, BASE);
const B = join(WT, 'bench');
const node = (...a) => execFileSync(process.execPath, a, { cwd: WT, stdio: 'inherit' });
execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: B, stdio: 'inherit', shell: true });

// 5. 用意・自己点検・測る・まとめる
const RESULTS = join(B, 'results', `${v}.jsonl`);
const reps = arg('reps', '3');
// 全部の頼みは画面で直接。Sandbox の中にはメモ帳・ペイント・電卓が無いので、--sandbox では
// file-ops・browser-read だけを Sandbox でも測る（0.1.21・0.1.23 と同じ測り方）。
const SANDBOX_TASKS = ['file-ops', 'browser-read'];
try {
  node(join(B, 'prepare.mjs'), '--version', v);
  node(join(B, 'selftest.mjs'));
  execFileSync('bash', [join(B, 'op.sh'), process.execPath, join(B, 'run.mjs'), '--version', v, '--reps', reps], { cwd: WT, stdio: 'inherit' });
} catch (e) {
  done({ state: 'failed', why: 'run-failed', version: v });
}
// Sandbox だけが失敗しても、画面で直接の結果は捨てない。Sandbox の分は「欠け」の印の行にして、状態を partial にする
let sandboxFailed = false;
if (process.argv.includes('--sandbox')) {
  const before = existsSync(RESULTS) ? readFileSync(RESULTS, 'utf8') : '';
  try {
    execFileSync('bash', [join(B, 'op.sh'), process.execPath, join(B, 'sandbox', 'sandbox.mjs'), 'run', '--version', v, '--tasks', SANDBOX_TASKS.join(','), '--reps', reps], { cwd: WT, stdio: 'inherit' });
  } catch (e) {
    sandboxFailed = true;
    // 途中まで足された Sandbox の行は、全部そろっていないので捨てて、欠けの印だけにする
    writeFileSync(RESULTS, before + SANDBOX_TASKS.map((task) => JSON.stringify({ v, model: 'pleiad-fireworks', task, mode: 'sandbox', skipped: 'sandbox-failed' }) + '\n').join(''));
  }
}
try {
  node(join(B, 'summarize.mjs'));
} catch (e) {
  done({ state: 'failed', why: 'summarize-failed', version: v });
}

// 6. 結果のファイルが「数と決まった記号だけ」かを確かめる
const bad = checkResults(RESULTS);
if (bad) done({ state: 'failed', why: `results-check: ${bad}`, version: v });

// 7. commit（push はしない）
const g = (...a) => sh('git', ['-c', 'user.name=tekalu1', '-c', 'user.email=82334772+tekalu1@users.noreply.github.com', ...a], { cwd: WT });
g('add', `bench/results/${v}.jsonl`, 'docs/bench/releases.md');
g('commit', '-q', '-m', sandboxFailed
  ? `bench: ${v} の PC 操作のベンチマークの結果（Windows Sandbox の分は欠け）`
  : `bench: ${v} の PC 操作のベンチマークの結果`);
done(sandboxFailed
  ? { state: 'partial', why: 'sandbox-failed', version: v, worktree: WT, branch }
  : { state: 'committed', version: v, worktree: WT, branch });
