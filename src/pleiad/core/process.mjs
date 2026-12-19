// Albireo: Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0）の core/process.mjs の代わり。
// 写した部品（agent-browser.mjs と host-shell.mjs）が使う run・runBackground・detach を、同じ引数と返り値の形で持つ。
// 保持役・起動専用プロセス（spawn-pool）・子の追跡は使わないので、Pleiad の run() からその部分だけを外してある。
import { spawn } from 'node:child_process';
import { systemTool } from './win-system.mjs';

/** taskkill 自身が返ってこないときの上限（非同期なので誰も待たないが、残さない） */
const TASKKILL_TIMEOUT_MS = 10_000;

/**
 * 完了を待つ子を 1 回走らせる。
 * 返り値は { exitCode, signal, stdout, stderr, durationMs, timedOut, stopped, truncated, leftover?, startError? }
 *   leftover は、子は終わったが出力のパイプを握ったプロセスが残った（exitCloseGraceMs を過ぎても close が来ない）
 *   onOutput(stream, piece) は、上限（maxOutputChars。文字数）に収まった分だけ呼ぶ
 */
export function run(command, args = [], {
  // Albireo の変更: 起動済みの子も同じ出力収集・停止処理に通す
  preparedChild = null,
  cwd, env, input = null, timeoutMs = 0, signal = null, onOutput = null,
  maxOutputChars = Infinity, windowsHide = true, detached = process.platform !== 'win32',
  stdio = ['ignore', 'pipe', 'pipe'], killTree = false, shell = false,
  exitCloseGraceMs = 0, killedCloseGraceMs = 0,
} = {}) {
  return new Promise(resolve => {
    const started = Date.now();
    const out = { stdout: '', stderr: '' };
    let truncated = false, timedOut = false, stopped = false, done = false;
    let child = null, exited = null, closeTimer = null, timer = null;
    let onAbort = () => {};
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(closeTimer);
      signal?.removeEventListener?.('abort', onAbort);
      resolve({ exitCode: null, signal: null, ...out, durationMs: Date.now() - started, timedOut, stopped, truncated, ...result });
    };
    const kill = () => {
      if (!child) return;
      if (!killTree) { try { child.kill('SIGKILL'); } catch { /* 既に終わっている */ } return; }
      // taskkill は待たない（同期版だとサーバー全体が止まる）。終わりは exit / close で見る
      if (process.platform === 'win32') {
        try {
          const killer = spawn(systemTool('taskkill'), ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore', timeout: TASKKILL_TIMEOUT_MS });
          killer.on('error', () => {});
          killer.unref();
        } catch { /* 起こせない。あとは exit / close が決める */ }
      } else { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* 既に終わっている */ } } }
    };
    onAbort = () => { stopped = true; if (exited) finish({}); else kill(); };
    if (signal?.aborted) { stopped = true; finish({}); return; }
    // input を渡すときは、標準入力を開ける（既定は 'ignore'）
    const childStdio = input != null && stdio[0] === 'ignore' ? ['pipe', ...stdio.slice(1)] : stdio;
    const argv = Array.isArray(args) ? args.map(String) : [];
    try {
      child = preparedChild ?? spawn(command, argv, { cwd, env, windowsHide, detached, stdio: childStdio, shell });
    } catch (error) { finish({ startError: String(error?.message ?? error) }); return; }
    signal?.addEventListener?.('abort', onAbort, { once: true });
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        if (exited) finish({}); else kill();
      }, timeoutMs);
    }
    if (input != null && child.stdin) {
      // 子が入力を読まずに終わる・落ちると、書き込みが EPIPE で失敗して 'error' になる。受け手が無いと未処理の例外でホストが落ちるので、ここでは捨てる
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    }
    for (const stream of ['stdout', 'stderr']) {
      const readable = child[stream];
      if (!readable) continue;
      readable.setEncoding('utf8');
      readable.on('data', (text) => {
        // 締めた後（止めて戻った後に、遅れて起きた子）に届いたものは、結果にも onOutput にも入れない
        if (done) return;
        const room = maxOutputChars - out[stream].length;
        // 上限を超えた出力は、もう読まない（メモリに溜めない）
        if (room <= 0) { truncated = true; readable.destroy(); return; }
        const piece = text.length > room ? text.slice(0, Math.max(0, room)) : text;
        if (piece.length < text.length) truncated = true;
        out[stream] += piece;
        onOutput?.(stream, piece);
      });
    }
    child.on('error', error => finish({ startError: String(error?.message ?? error), startCode: error?.code ?? null }));
    child.on('close', (code, sig) => finish(stopped || timedOut ? {} : { exitCode: code, signal: sig ?? null }));
    child.on('exit', (code, sig) => {
      if (done) return;
      exited = { exitCode: code, signal: sig ?? null };
      const grace = stopped || timedOut ? killedCloseGraceMs : exitCloseGraceMs;
      if (grace <= 0) return;
      closeTimer = setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        finish(stopped || timedOut ? {} : { ...exited, leftover: true });
      }, grace);
      closeTimer.unref?.();
    });
  });
}

/** Pleiad が自分から始める裏の作業向けの run（Albireo では run と同じ。止める・時間切れは木ごとに止める） */
export function runBackground(command, args = [], options = {}) {
  return run(command, args, { killTree: true, exitCloseGraceMs: 2_000, killedCloseGraceMs: 500, ...options });
}

/** 親の子でない形で起こす（標準入出力を受け継がない）。pid だけ返す */
export async function detach(command, args = [], { cwd, env, windowsHide = true, windowsVerbatimArguments = false } = {}) {
  const child = spawn(command, Array.isArray(args) ? args.map(String) : [], { cwd, env, detached: true, stdio: 'ignore', windowsHide, windowsVerbatimArguments });
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  child.on('error', () => {});
  child.unref();
  return { pid: child.pid };
}
