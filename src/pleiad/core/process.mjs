// Albireo: Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0）の core/process.mjs の代わり。
// agent-browser.mjs が使う run・runBackground・detach だけを、同じ引数と返り値の形で持つ（保持役・起動専用プロセスは使わない）。
import { spawn } from 'node:child_process';

/** 完了を待つ短命の子。返り値は { exitCode, signal, stdout, stderr, durationMs, timedOut, stopped, truncated, startError? } */
export function run(command, args = [], { cwd, env, input = null, timeoutMs = 0, signal = null, maxOutputChars = Infinity, windowsHide = true, shell = false } = {}) {
  return new Promise(resolve => {
    const started = Date.now();
    const out = { stdout: '', stderr: '' };
    let timedOut = false, stopped = false, truncated = false, done = false, timer = null;
    const finish = result => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      resolve({ exitCode: null, signal: null, ...out, durationMs: Date.now() - started, timedOut, stopped, truncated, ...result });
    };
    let child;
    try { child = spawn(command, args.map(String), { cwd, env, windowsHide, shell, stdio: ['pipe', 'pipe', 'pipe'] }); }
    catch (error) { finish({ startError: error }); return; }
    const onAbort = () => { stopped = true; try { child.kill('SIGKILL'); } catch { /* 終わっている */ } };
    if (signal?.aborted) onAbort(); else signal?.addEventListener?.('abort', onAbort, { once: true });
    if (timeoutMs > 0) timer = setTimeout(() => { timedOut = true; try { child.kill('SIGKILL'); } catch { /* 終わっている */ } }, timeoutMs);
    const collect = name => chunk => {
      if (out[name].length >= maxOutputChars) { truncated = true; return; }
      out[name] += chunk.toString('utf8');
      if (out[name].length > maxOutputChars) { out[name] = out[name].slice(0, maxOutputChars); truncated = true; }
    };
    child.stdout.on('data', collect('stdout'));
    child.stderr.on('data', collect('stderr'));
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? undefined);
    child.on('error', error => finish({ startError: error }));
    child.on('close', (exitCode, sig) => finish({ exitCode, signal: sig }));
  });
}

/** Pleiad が自分から始める裏の作業向けの run（Albireo では run と同じ） */
export const runBackground = run;

/** 親の子でない形で起こす（標準入出力を受け継がない）。pid だけ返す */
export async function detach(command, args = [], { cwd, env, windowsHide = true, windowsVerbatimArguments = false } = {}) {
  const child = spawn(command, Array.isArray(args) ? args.map(String) : [], { cwd, env, detached: true, stdio: 'ignore', windowsHide, windowsVerbatimArguments });
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  child.unref();
  return { pid: child.pid };
}
