// CLI の有無とログインの有無（エージェントの選ぶ欄と状態の行に出す）。
// Pleiad の core/backends/agents.mjs（入れ方）・claude.mjs / codex.mjs / opencode.mjs / antigravity.mjs / devin.mjs / grok.mjs（ログインの見分け）に合わせる。
// 鍵もトークンの中身も読まない・返さない（ログインしているかどうかと、アカウントの名前だけ）。
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CLI_KINDS, type AgentCliInfo, type AgentKind, type AgentLoginStatus } from '@shared/agent';
import { cliEnv, findCli } from './claude-path';
import { codexLogin } from './codex-app';
import { copilotLogin } from './copilot';

const home = () => process.env.USERPROFILE || process.env.HOME || homedir();
/** 状態を確かめる CLI の 1 回の上限（agy models・devin auth status・grok models・codex の account/read・copilot の ACP の起こし直し） */
const STATUS_TIMEOUT_MS = 8_000;

const INSTALL: Partial<Record<AgentKind, { url: string; command?: string }>> = {
  'claude-code': {
    url: 'https://code.claude.com/docs/en/setup',
    command: process.platform === 'win32' ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash',
  },
  codex: {
    url: 'https://developers.openai.com/codex/cli/',
    command: process.platform === 'win32' ? undefined : 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
  },
  copilot: {
    url: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli',
    command: process.platform === 'win32' ? 'winget install GitHub.Copilot' : 'curl -fsSL https://gh.io/copilot-install | bash',
  },
  opencode: { url: 'https://opencode.ai/docs/' },
  antigravity: { url: 'https://antigravity.google/docs/cli/install/' },
  devin: { url: 'https://docs.devin.ai/cli' },
  grok: { url: 'https://x.ai/cli' },
};

/** 人が端末で打つログインのコマンド（Pleiad の各 backend の案内と同じ。agy は login を持たず、起動すると案内する） */
export const LOGIN_COMMAND: Record<(typeof CLI_KINDS)[number], string> = {
  'claude-code': 'claude auth login', codex: 'codex login', copilot: 'copilot login', opencode: 'opencode auth login',
  antigravity: 'agy', devin: 'devin auth login', grok: 'grok login',
};

interface RunResult { ran: boolean; code: number | null; out: string; err: string }

export function runCapture(file: string, args: string[], timeoutMs: number): Promise<RunResult> {
  return new Promise(resolve => {
    let out = '', err = '', settled = false;
    let child: ReturnType<typeof spawn>;
    const finish = (ran: boolean, code: number | null) => {
      if (settled) return; settled = true; clearTimeout(timer);
      resolve({ ran, code, out, err });
    };
    const timer = setTimeout(() => { try { child?.kill(); } catch { /* 既に終わっている */ } finish(false, null); }, timeoutMs);
    try {
      child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: cliEnv() });
    } catch { finish(false, null); return; }
    child.stdout?.setEncoding('utf8'); child.stdout?.on('data', c => { out += c; });
    child.stderr?.setEncoding('utf8'); child.stderr?.on('data', c => { err += c; });
    child.once('error', () => finish(false, null));
    child.once('close', code => finish(true, code));
  });
}

function readJson(file: string): unknown {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

// Claude Code のログイン：~/.claude/.credentials.json（OAuth）か ~/.claude.json のアカウント、または環境変数。
// Mac は鍵束に持つのでファイルでは確かめられない（unconfirmed）。
function claudeLogin(): AgentLoginStatus {
  // Claude Code の子には Albireo の接続先の鍵（ANTHROPIC_API_KEY）を渡さない（claude.ts の environment）。
  // ログイン済みと見なすのは、実際に子へ渡す CLAUDE_CODE_OAUTH_TOKEN と、CLI が保存したログインだけ
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN) return { loggedIn: true, account: null };
  const h = home();
  const cred = readJson(join(h, '.claude', '.credentials.json')) as { claudeAiOauth?: { accessToken?: string; refreshToken?: string } } | null;
  if (cred?.claudeAiOauth?.accessToken || cred?.claudeAiOauth?.refreshToken) return { loggedIn: true, account: null };
  const cfg = readJson(join(h, '.claude.json')) as { oauthAccount?: { emailAddress?: string; accountUuid?: string } } | null;
  if (cfg?.oauthAccount?.emailAddress || cfg?.oauthAccount?.accountUuid) return { loggedIn: true, account: cfg.oauthAccount.emailAddress ?? null };
  return { loggedIn: false, ...(process.platform === 'darwin' ? { unconfirmed: true } : {}) };
}

/**
 * `agy models` の出力を ID に分ける（Pleiad の core/backends/antigravity-models.mjs の parseAgyModels と同じ）。
 * 「id<TAB>表示名」（タブが無ければ 2 つ以上の空白）。見出し（Fetching… など）と ID でない行は捨てる
 */
export function parseAgyModels(text: string): string[] {
  const ids: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '').trim();
    if (!line || /^(Fetching|Available|Error)/i.test(line)) continue;
    const id = line.split(/\t|\s{2,}/)[0]?.trim() ?? '';
    if (/^[A-Za-z0-9][\w.-]*$/.test(id) && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** `agy models`。--log-file は agy 全体のフラグなのでサブコマンドより前（Pleiad の spawnModels と同じ）。ログは読まずに消す */
export async function agyModels(file: string, timeoutMs: number): Promise<RunResult> {
  const dir = mkdtempSync(join(tmpdir(), 'albireo-agy-'));
  try {
    return await runCapture(file, ['--log-file', join(dir, 'agy.log'), 'models'], timeoutMs);
  } finally { try { rmSync(dir, { recursive: true, force: true }); } catch { /* 消せなくても続ける */ } }
}

// Antigravity：`agy models` が通るか。未ログインは「Please sign in」で落ちる（Pleiad の auth.status と同じ）。
async function antigravityLogin(file: string): Promise<AgentLoginStatus> {
  const r = await agyModels(file, STATUS_TIMEOUT_MS);
  if (!r.ran) return { loggedIn: false, unconfirmed: true };
  const text = `${r.out}\n${r.err}`;
  if (/sign in|not logged in|login|authenticate/i.test(text)) return { loggedIn: false };
  if (r.code === 0 && r.out.trim()) return { loggedIn: true, account: null };
  return { loggedIn: false, unconfirmed: true };
}

// Devin：`devin auth status`（JSON の authenticated か「Logged in」の文）。
export async function devinLogin(file: string): Promise<AgentLoginStatus> {
  const r = await runCapture(file, ['auth', 'status'], STATUS_TIMEOUT_MS);
  if (!r.ran) return { loggedIn: false, unconfirmed: true };
  try {
    const parsed = JSON.parse(r.out.trim()) as { authenticated?: boolean; name?: string; user?: string };
    if (typeof parsed.authenticated === 'boolean') return { loggedIn: parsed.authenticated, account: parsed.authenticated ? (parsed.name ?? parsed.user ?? null) : null };
  } catch { /* 人向けの文 */ }
  const text = `${r.out}\n${r.err}`;
  if (/logged in/i.test(text)) return { loggedIn: true, account: /^\s*Name:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? null };
  return { loggedIn: false };
}

// Grok：XAI_API_KEY、~/.grok/auth.json の中身、または `grok models` が通るか（Pleiad の signedInState と同じ）。
export async function grokLogin(file: string): Promise<AgentLoginStatus> {
  if (process.env.XAI_API_KEY) return { loggedIn: true, account: null };
  const dir = process.env.GROK_HOME || join(home(), '.grok');
  const auth = readJson(join(dir, 'auth.json'));
  if (auth && typeof auth === 'object' && !Array.isArray(auth) && Object.keys(auth).length) return { loggedIn: true, account: null };
  const r = await runCapture(file, ['models'], STATUS_TIMEOUT_MS);
  if (!r.ran) return { loggedIn: false, unconfirmed: true };
  const text = `${r.out}\n${r.err}`;
  return { loggedIn: r.code === 0 && !/not authenticated/i.test(text) };
}

/** OpenCode のデータの置き場（Pleiad の opencode-accounts.mjs の defaultOpencodeData と同じ。Windows も XDG の形） */
const opencodeData = () => resolve(process.env.XDG_DATA_HOME || join(home(), '.local', 'share'), 'opencode');

/**
 * OpenCode につないだ接続先の名前（auth.json と、新しい版の opencode.db の credential の表）。中身（鍵・トークン）は読まない。
 * Pleiad の opencode-accounts.mjs の readAccountAuth と同じ置き場を読む
 */
export function opencodeProviders(dir = opencodeData()): string[] {
  const names = new Set<string>();
  const auth = readJson(join(dir, 'auth.json'));
  if (auth && typeof auth === 'object' && !Array.isArray(auth)) for (const name of Object.keys(auth)) names.add(name);
  try {
    const sqlite = process.getBuiltinModule?.('node:sqlite') as typeof import('node:sqlite') | undefined;
    if (sqlite) {
      const db = new sqlite.DatabaseSync(join(dir, 'opencode.db'), { readOnly: true });
      try {
        for (const row of db.prepare('SELECT integration_id FROM credential').all()) {
          if (typeof row.integration_id === 'string') names.add(row.integration_id);
        }
      } finally { db.close(); }
    }
  } catch { /* DB が無い・古い版（auth.json だけ） */ }
  return [...names].sort();
}

/** 接続先の名前の印（ログインを待つ間、増えた・替わったかを見る） */
export function opencodeStamp(): string {
  return createHash('sha256').update(opencodeProviders().join('\n')).digest('hex');
}

// OpenCode：無料のモデル（opencode）はログイン無しで使えるので、入っていればログイン済みとして、つないだ接続先を出す
// （Pleiad の opencode.mjs の auth.status と同じ。サーバーは起こさず、資格情報の置き場の名前だけを読む）。
function opencodeLogin(): AgentLoginStatus {
  return { loggedIn: true, account: opencodeProviders().join(', ') || null };
}

/**
 * 実行でログインを断られたエージェント（認証の誤り。Pleiad の claude-normalize.mjs の authFailure・grok の isAuthError と同じく、
 * 実行の誤りで分かる期限切れ）。資格情報のファイルは残っていても、ログインし直すまで expired として出す
 */
const rejected = new Set<AgentKind>();

export function noteLoginRejected(kind: AgentKind): void {
  if (!(CLI_KINDS as readonly string[]).includes(kind) || rejected.has(kind)) return;
  rejected.add(kind);
  cache.delete(kind);
}

export function noteLoginWorked(kind: AgentKind): void {
  if (rejected.delete(kind)) cache.delete(kind);
}

const cache = new Map<AgentKind, { at: number; value: AgentCliInfo }>();
const TTL = 20_000;

function baseInfo(kind: (typeof CLI_KINDS)[number], file: string | undefined): AgentCliInfo {
  const install = INSTALL[kind];
  return {
    installed: !!file,
    ...(install?.url ? { installUrl: install.url } : {}),
    ...(install?.command ? { installCommand: install.command } : {}),
    loginCommand: LOGIN_COMMAND[kind],
  };
}

async function inspect(kind: (typeof CLI_KINDS)[number]): Promise<AgentCliInfo> {
  const file = findCli(kind);
  const base = baseInfo(kind, file);
  if (!file) return base;
  try {
    const login = await loginStatus(kind, file);
    return { ...base, login: login.loggedIn && rejected.has(kind) ? { ...login, loggedIn: false, expired: true } : login };
  } catch {
    // 状態を確かめる途中の例外は「未インストール」にしない（入っているが確かめられなかった）
    return { ...base, login: { loggedIn: false, unconfirmed: true } };
  }
}

/** その PC のログインの状態（ファイルか CLI に聞く） */
export function loginStatus(kind: (typeof CLI_KINDS)[number], file: string): Promise<AgentLoginStatus> | AgentLoginStatus {
  switch (kind) {
    case 'claude-code': return claudeLogin();
    case 'codex': return codexLogin(file, STATUS_TIMEOUT_MS);
    case 'copilot': return copilotLogin(file, STATUS_TIMEOUT_MS);
    case 'opencode': return opencodeLogin();
    case 'antigravity': return antigravityLogin(file);
    case 'devin': return devinLogin(file);
    case 'grok': return grokLogin(file);
  }
}

export async function cliInfos({ refresh = false, kind }: { refresh?: boolean; kind?: AgentKind } = {}): Promise<Partial<Record<AgentKind, AgentCliInfo>>> {
  const now = Date.now();
  const kinds = kind ? CLI_KINDS.filter(k => k === kind) : CLI_KINDS;
  const entries = await Promise.all(kinds.map(async k => {
    const hit = cache.get(k);
    if (!refresh && hit && now - hit.at < TTL) return [k, hit.value] as const;
    let value: AgentCliInfo;
    try { value = await inspect(k); }
    catch {
      let file: string | undefined;
      try { file = findCli(k); } catch { /* 見つけられなくても未インストールとは断定しない */ }
      value = { ...baseInfo(k, file), login: { loggedIn: false, unconfirmed: true } };
    }
    cache.set(k, { at: Date.now(), value });
    return [k, value] as const;
  }));
  return Object.fromEntries(entries);
}

/** 控えを捨てる（ログインの後・試験） */
export function clearCliCache(): void { cache.clear(); }
