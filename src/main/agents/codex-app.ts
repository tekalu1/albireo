// Codex の app-server に、ログインの状態・モデルの一覧・ログインを聞く（Pleiad の core/backends/codex.mjs の auth と model/list に合わせる）。
// その PC の Codex の設定（~/.codex）とログインのまま使う。トークンの中身は読まない・返さない。
import type { AgentLoginStatus } from '@shared/agent';
import { CHECK_TIMEOUT_MS } from '@shared/execution-limits';
import { CODEX_INITIALIZE } from './codex';
import { startRpc, type StdioRpc } from './stdio-rpc';

/** model/list の cursor を追う上限。Pleiad の codex.mjs の MAX_MODEL_PAGES と同じ（モデルがこれを超えることは実際には無い） */
const MAX_MODEL_PAGES = 20; // wait: Codex が nextCursor を返し続けても、一覧の読み取りを終える
/** ログインの戻り先の待ち受け（localhost:1455）を閉じる頼みを待つ間。Pleiad の codex.mjs の account/login/cancel と同じ */
const CANCEL_WAIT_MS = 5_000;

async function open(file: string, timeoutMs: number): Promise<StdioRpc> {
  const rpc = startRpc(file, ['app-server'], { jsonrpc: false });
  try {
    await rpc.request('initialize', CODEX_INITIALIZE, timeoutMs);
    rpc.notify('initialized');
    return rpc;
  } catch (error) {
    rpc.close();
    throw error;
  }
}

/** account/read。account が無ければ未ログイン。ChatGPT のログインはメールを名前に出す（Pleiad の auth.status と同じ） */
export function accountStatus(result: Record<string, unknown>): AgentLoginStatus {
  const a = result.account as { type?: string; email?: string } | null | undefined;
  if (!a) return { loggedIn: false };
  return { loggedIn: true, account: a.type === 'chatgpt' ? (a.email || 'ChatGPT') : (a.type ?? null) };
}

export async function codexLogin(file: string, timeoutMs: number): Promise<AgentLoginStatus> {
  let rpc: StdioRpc | undefined;
  try {
    rpc = await open(file, timeoutMs);
    return accountStatus(await rpc.request('account/read', {}, timeoutMs));
  } catch {
    // 答えない・落ちたのは「ログインしていない」ではない（確かめられなかった）
    return { loggedIn: false, unconfirmed: true };
  } finally { rpc?.close(); }
}

/** model/list の行から、選ぶ欄に出す ID（隠すものは外す。Codex の並びのまま。重なりは 1 つ） */
export function codexModelIds(rows: unknown[]): string[] {
  const ids = rows.flatMap(row => {
    const m = row as { id?: unknown; hidden?: unknown } | null;
    return m && typeof m.id === 'string' && m.id && !m.hidden ? [m.id] : [];
  });
  return [...new Set(ids)];
}

/** model/list を nextCursor を追って全部読む。途中で落ちたら全体を失敗にする（半端な一覧を出さない） */
export async function codexModels(file: string): Promise<string[]> {
  const rpc = await open(file, CHECK_TIMEOUT_MS);
  try {
    const rows: unknown[] = [];
    let cursor: unknown = null;
    for (let page = 0; page < MAX_MODEL_PAGES; page += 1) {
      const res = await rpc.request('model/list', cursor == null ? {} : { cursor }, CHECK_TIMEOUT_MS);
      rows.push(...(Array.isArray(res.data) ? res.data : []));
      cursor = res.nextCursor ?? null;
      if (cursor == null) return codexModelIds(rows);
    }
    throw new Error('too many pages');
  } finally { rpc.close(); }
}

/**
 * ChatGPT のログイン（Pleiad の codex.mjs の auth.login と同じ）。account/login/start の authUrl を開き、
 * account/login/completed の知らせを待つ。完了の知らせは始める応答より先に来ることがあるので、先に聞き始める。
 * やめた・時間切れ（signal）は待ち受けを閉じて投げる
 */
export async function codexSignIn(file: string, signal: AbortSignal, openUrl: (url: string) => Promise<void>): Promise<void> {
  signal.throwIfAborted();
  const rpc = await open(file, CHECK_TIMEOUT_MS);
  let loginId: string | null | undefined;
  const early: Record<string, unknown>[] = [];
  let accept!: (params: Record<string, unknown>) => void;
  const completed = new Promise<void>((resolve, reject) => {
    accept = p => (p.success ? resolve() : reject(new Error('login failed')));
  });
  completed.catch(() => {});
  const off = rpc.onNotify((method, params) => {
    if (method !== 'account/login/completed') return;
    if (loginId === undefined) { early.push(params); return; }
    if (!loginId || params.loginId === loginId) accept(params);
  });
  const abort = () => accept({ success: false });
  signal.addEventListener('abort', abort, { once: true });
  void rpc.closed.then(abort);
  try {
    const res = await rpc.request('account/login/start', { type: 'chatgpt' }, CHECK_TIMEOUT_MS);
    loginId = typeof res.loginId === 'string' ? res.loginId : null;
    const url = typeof res.authUrl === 'string' ? res.authUrl : null;
    for (const p of early) if (!loginId || p.loginId === loginId) accept(p);
    signal.throwIfAborted();
    if (!url || !/^https:\/\//i.test(url)) throw new Error('no auth url');
    await openUrl(url);
    await completed;
  } catch (error) {
    // app-server がログインの戻り先（localhost:1455）の待ち受けを閉じる
    if (loginId) await rpc.request('account/login/cancel', { loginId }, CANCEL_WAIT_MS).catch(() => {});
    throw error;
  } finally {
    off();
    signal.removeEventListener('abort', abort);
    rpc.close();
  }
}
