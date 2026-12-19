// 新しい Release があれば、ベンチマークを回して結果の commit を作る（ルーティンが呼ぶ 1 本のコマンド）。
//   node bench/auto.mjs [--min-idle 30] [--reps 3] [--sandbox]
// 終わりに 1 行の JSON を出す：{"state":"no-new"|"postponed"|"committed"|"failed", ...}
// push と PR は、呼んだ側（MSI に立てた委譲の子）が remote-write-guard で確かめてから行う（bench/routine-prompt.md）。
// 鍵は bench/op.sh を通して渡す（FIREWORKS_API_KEY が環境にあればそれ、無ければ 1Password の参照）。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const REPO = arg('repo', 'tekalu1/albireo');
const WT = arg('worktree', join(homedir(), 'work', 'albireo-bench-auto'));
const minIdle = Number(arg('min-idle', '30'));
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...opts }).trim();
const done = (o) => { console.log(JSON.stringify(o)); process.exit(o.state === 'failed' ? 1 : 0); };

// 1. 最新の版
const latest = JSON.parse(sh('gh', ['release', 'list', '-R', REPO, '--exclude-drafts', '--exclude-pre-releases', '-L', '1', '--json', 'tagName']))[0]?.tagName;
if (!latest) done({ state: 'failed', why: 'no-release' });
const v = latest.replace(/^v/, '');

// 2. もう測った版か（main にあるか、結果の枝がもう出ているか）
const git = (...a) => sh('git', a, { cwd: HERE });
git('fetch', '-q', 'origin');
// 測るコードの元：main に bench/ が入っていれば main、まだなら feat/release-bench
const hasBench = (ref) => { try { git('cat-file', '-e', `${ref}:bench/auto.mjs`); return true; } catch { return false; } };
const BASE = arg('base', hasBench('origin/main') ? 'origin/main' : 'origin/feat/release-bench');
if (!hasBench(BASE)) done({ state: 'failed', why: 'no-bench-on-base', version: v });
const has =(ref) => { try { git('cat-file', '-e', `${ref}:bench/results/${v}.jsonl`); return true; } catch { return false; } };
const onMain = has('origin/main') || (BASE !== 'origin/main' && has(BASE));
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
if (existsSync(WT)) { try { git('worktree', 'remove', '--force', WT); } catch { /* 前の残り */ } }
try { git('branch', '-D', branch); } catch { /* 無い */ }
git('worktree', 'add', '-q', '-b', branch, WT, BASE);
const B = join(WT, 'bench');
const node = (...a) => execFileSync(process.execPath, a, { cwd: WT, stdio: 'inherit' });
execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: B, stdio: 'inherit', shell: true });

// 5. 用意・自己点検・測る・まとめる
try {
  node(join(B, 'prepare.mjs'), '--version', v);
  node(join(B, 'selftest.mjs'));
  const reps = arg('reps', '3');
  if (process.argv.includes('--sandbox')) {
    execFileSync('bash', [join(B, 'op.sh'), process.execPath, join(B, 'sandbox', 'sandbox.mjs'), 'run', '--version', v, '--reps', reps], { cwd: WT, stdio: 'inherit' });
    execFileSync('bash', [join(B, 'op.sh'), process.execPath, join(B, 'run.mjs'), '--version', v, '--reps', reps, '--models', 'claude-code'], { cwd: WT, stdio: 'inherit' });
  } else {
    execFileSync('bash', [join(B, 'op.sh'), process.execPath, join(B, 'run.mjs'), '--version', v, '--reps', reps], { cwd: WT, stdio: 'inherit' });
  }
  node(join(B, 'summarize.mjs'));
} catch (e) {
  done({ state: 'failed', why: 'run-failed', version: v });
}

// 6. 結果のファイルが「数と決まった記号だけ」かを確かめる
const bad = checkResults(join(B, 'results', `${v}.jsonl`));
if (bad) done({ state: 'failed', why: `results-check: ${bad}`, version: v });

// 7. commit（push はしない）
const g = (...a) => sh('git', ['-c', 'user.name=tekalu1', '-c', 'user.email=82334772+tekalu1@users.noreply.github.com', ...a], { cwd: WT });
g('add', `bench/results/${v}.jsonl`, 'docs/bench/releases.md');
g('commit', '-q', '-m', `bench: ${v} の PC 操作のベンチマークの結果`);
done({ state: 'committed', version: v, worktree: WT, branch });

/** 1 行ずつ、決まった項目と形だけかを見る。問題があればその説明を返す */
function checkResults(file) {
  if (!existsSync(file)) return 'no results file';
  const NUM = new Set(['rep', 'ms', 'tools', 'llm', 'tokIn', 'tokOut', 'cacheRead', 'shellInput', 'newFiles', 'stopMs', 'afterTools', 'afterOps', 'llmAfter']);
  const BOOL = new Set(['ok', 'side', 'timeout', 'replied']);
  const CODE = new Set(['model', 'task', 'mode', 'why', 'sideWhy', 'skipped']);
  for (const [i, line] of readFileSync(file, 'utf8').split('\n').filter(Boolean).entries()) {
    let r;
    try { r = JSON.parse(line); } catch { return `line ${i + 1}: not JSON`; }
    for (const [k, val] of Object.entries(r)) {
      if (k === 'v') { if (!/^\d+\.\d+\.\d+$/.test(val)) return `line ${i + 1}: v`; continue; }
      if (NUM.has(k)) { if (val !== null && typeof val !== 'number') return `line ${i + 1}: ${k}`; continue; }
      if (BOOL.has(k)) { if (typeof val !== 'boolean') return `line ${i + 1}: ${k}`; continue; }
      if (CODE.has(k)) { if (typeof val !== 'string' || !/^[a-z0-9-]{1,40}$/.test(val)) return `line ${i + 1}: ${k}`; continue; }
      if (k === 'error') { if (typeof val !== 'string' || /[A-Za-z]:\\|\/Users\/|@|sk-|fw_/.test(val) || val.length > 120) return `line ${i + 1}: error`; continue; }
      return `line ${i + 1}: unknown key ${k}`;
    }
  }
  return null;
}
