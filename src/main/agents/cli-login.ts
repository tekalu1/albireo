// CLI のエージェントのログインを始める（設定の［ログイン］。agent:login）。Pleiad の各 backend の auth.login に合わせる:
// - Claude Code：`claude auth login` を起こし、終わる（0 で終わればログイン済み）まで待つ。ブラウザーは CLI が開く（core/auth/claude-cli.mjs）
// - Codex：app-server の account/login/start（ChatGPT）の URL を開き、完了の知らせを待つ（core/backends/codex.mjs）
// - Antigravity：`agy acp` に authenticate（oauth-personal）を送り、agy が開いたブラウザーでのログインを待つ（core/backends/antigravity.mjs）
// - OpenCode・Devin・Grok・Copilot：ログインは端末でしか受けないので、ログインのコマンドを端末で開き、状態が通るまで見張る
//   （Pleiad はコマンドを画面に出して人が打つ。Albireo は端末を開いてそのコマンドを走らせる）
// 待つのは LOGIN_TIMEOUT_MS まで。同じエージェントの［ログイン］が重なったら同じ待ちを返す。cancel で待つのをやめる。
import { spawn, type ChildProcess } from 'node:child_process';
import { homedir } from 'node:os';
import { shell } from 'electron';
import { CLI_KINDS, type AgentInvoke, type AgentKind } from '@shared/agent';
import { CHECK_TIMEOUT_MS, LOGIN_TIMEOUT_MS } from '@shared/execution-limits';
import { cliEnv, findCli } from './claude-path';
import { retryKind } from './connections';
import { clearCliCache, devinLogin, grokLogin, noteLoginWorked, opencodeProviders, opencodeStamp } from './cli-status';
import { codexSignIn } from './codex-app';
import { copilotLogin } from './copilot';
import { startRpc } from './stdio-rpc';

type Res = AgentInvoke['agent:login']['res'];
type CliKind = (typeof CLI_KINDS)[number];
type Reason = NonNullable<Res['error']>;

/** 端末でのログインが済んだかを見る間隔。Pleiad の devin.mjs・grok.mjs・opencode.mjs の LOGIN_POLL_MS と同じ */
const LOGIN_POLL_MS = 3_000;
/** Antigravity のログインの方式（Pleiad の antigravity-accounts.mjs の DEFAULT_LOGIN_METHOD。個人の Google アカウント） */
const AGY_LOGIN_METHOD = 'oauth-personal';

class LoginError extends Error {
  constructor(readonly reason: Reason) { super(reason); }
}

const running = new Map<AgentKind, { promise: Promise<Res>; cancel(): void }>();

/** cancel のときは待っているログインをやめ、やめたことを返す（待っていたログインも cancelled で返る） */
export function login({ kind, cancel }: AgentInvoke['agent:login']['req']): Promise<Res> {
  if (cancel) {
    running.get(kind)?.cancel();
    return Promise.resolve({ ok: false, error: 'cancelled' });
  }
  const current = running.get(kind);
  if (current) return current.promise;
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(LOGIN_TIMEOUT_MS)]);
  const promise = signIn(kind, signal).then(
    (): Res => { noteLoginWorked(kind); retryKind(kind); return { ok: true }; },
    (error): Res => ({
      ok: false,
      error: stop.signal.aborted ? 'cancelled' : error instanceof LoginError ? error.reason : 'failed',
    }),
  ).finally(() => {
    running.delete(kind);
    // 次の agent:cli で読み直す（ログインの状態が替わった）
    clearCliCache();
  });
  running.set(kind, { promise, cancel: () => stop.abort() });
  return promise;
}

async function signIn(kind: AgentKind, signal: AbortSignal): Promise<void> {
  if (!(CLI_KINDS as readonly string[]).includes(kind)) throw new LoginError('unsupported');
  const file = findCli(kind);
  if (!file) throw new LoginError('notInstalled');
  switch (kind as CliKind) {
    case 'claude-code': return claudeSignIn(file, signal);
    case 'codex': return codexSignIn(file, signal, url => shell.openExternal(url));
    case 'antigravity': return agySignIn(file, signal);
    case 'devin': {
      if ((await devinLogin(file)).loggedIn) return;
      await openTerminal(file, ['auth', 'login']);
      return watch(signal, async () => (await devinLogin(file)).loggedIn);
    }
    case 'grok': {
      if ((await grokLogin(file)).loggedIn) return;
      await openTerminal(file, ['login']);
      return watch(signal, async () => (await grokLogin(file)).loggedIn);
    }
    case 'copilot': {
      // `copilot login` は端末でブラウザーのログインを進める（Pleiad の copilot.mjs の auth.login と同じく、済むまで状態を見張る）
      if ((await copilotLogin(file, CHECK_TIMEOUT_MS)).loggedIn) return;
      await openTerminal(file, ['login']);
      return watch(signal, async () => (await copilotLogin(file, CHECK_TIMEOUT_MS)).loggedIn);
    }
    case 'opencode': {
      // つないだ接続先が替わって 1 つ以上あれば済んだ（Pleiad の opencode.mjs の login と同じ見方）
      const seen = opencodeStamp();
      await openTerminal(file, ['auth', 'login']);
      return watch(signal, async () => opencodeStamp() !== seen && opencodeProviders().length > 0);
    }
  }
}

/** done が true になるまで LOGIN_POLL_MS ごとに見る。signal（やめた・時間切れ）で投げる */
async function watch(signal: AbortSignal, done: () => Promise<boolean>): Promise<void> {
  while (true) {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, LOGIN_POLL_MS);
      const abort = () => { clearTimeout(timer); reject(signal.reason); };
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    });
    if (await done()) return;
  }
}

/** 子が終わるまで待つ。signal で子を止めて投げる */
function waitExit(child: ChildProcess, signal: AbortSignal): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const abort = () => { try { child.kill(); } catch { /* 既に終わっている */ } reject(signal.reason); };
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    child.once('error', () => { signal.removeEventListener('abort', abort); reject(new LoginError('failed')); });
    child.once('close', code => { signal.removeEventListener('abort', abort); resolve(code); });
  });
}

/** Windows で claude の場所が cli.js（npm の入れ方）なら、Electron を Node として使って起こす */
function spawnCli(file: string, args: string[]): ChildProcess {
  const script = file.endsWith('.js');
  return spawn(script ? process.execPath : file, script ? [file, ...args] : args, {
    windowsHide: true, cwd: homedir(), stdio: ['ignore', 'ignore', 'ignore'],
    env: { ...cliEnv(), ...(script ? { ELECTRON_RUN_AS_NODE: '1' } : {}) },
  });
}

async function claudeSignIn(file: string, signal: AbortSignal): Promise<void> {
  const code = await waitExit(spawnCli(file, ['auth', 'login']), signal);
  if (code !== 0) throw new LoginError('failed');
}

async function agySignIn(file: string, signal: AbortSignal): Promise<void> {
  const rpc = startRpc(file, ['acp'], { jsonrpc: true });
  const abort = () => rpc.close();
  signal.addEventListener('abort', abort, { once: true });
  try {
    const init = await rpc.request('initialize', {
      protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'albireo', version: '1.0.0' },
    }, CHECK_TIMEOUT_MS);
    const offered = Array.isArray(init.authMethods) ? init.authMethods.map(m => (m as { id?: unknown })?.id) : [];
    if (offered.length && !offered.includes(AGY_LOGIN_METHOD)) throw new LoginError('failed');
    signal.throwIfAborted();
    // agy がブラウザーを開き、ログインが済むと答える。待つのは signal（LOGIN_TIMEOUT_MS）まで
    await rpc.request('authenticate', { methodId: AGY_LOGIN_METHOD }, LOGIN_TIMEOUT_MS);
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    rpc.close();
  }
}

/** 端末の 1 語（空白や引用符を含めば囲む） */
const quoteWin = (arg: string) => (/[\s"&|<>^]/.test(arg) ? `"${arg.replaceAll('"', '""')}"` : arg);
const quoteSh = (arg: string) => `'${arg.replaceAll("'", `'\\''`)}'`;

/**
 * 端末を開いて、ログインのコマンドを走らせる。人が端末で選ぶ・コードを打つ CLI のため（終わった後も窓は残す）。
 * Windows は新しいコンソール（start ... cmd /k）、Mac はターミナル（osascript）、ほかは x-terminal-emulator。開けなければ unsupported
 */
export function terminalCommand(file: string, args: string[], platform = process.platform): { command: string; args: string[] } | null {
  if (platform === 'win32') {
    const line = [file, ...args].map(quoteWin).join(' ');
    // /s /c は外側の引用符 1 組を外す。cmd /k も中の 1 行の外側の 1 組を外す（パスに空白があっても崩れない）
    return { command: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"start "Albireo" cmd.exe /k "${line}""`] };
  }
  if (platform === 'darwin') {
    const line = [file, ...args].map(quoteSh).join(' ').replaceAll('\\', '\\\\').replaceAll('"', '\\"');
    return { command: 'osascript', args: ['-e', `tell application "Terminal" to do script "${line}"`, '-e', 'tell application "Terminal" to activate'] };
  }
  if (platform === 'linux') return { command: 'x-terminal-emulator', args: ['-e', file, ...args] };
  return null;
}

function openTerminal(file: string, args: string[]): Promise<void> {
  const target = terminalCommand(file, args);
  if (!target) return Promise.reject(new LoginError('unsupported'));
  return new Promise((resolve, reject) => {
    const child = spawn(target.command, target.args, {
      detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: process.platform === 'win32', env: cliEnv(),
    });
    child.once('error', () => reject(new LoginError('unsupported')));
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}
