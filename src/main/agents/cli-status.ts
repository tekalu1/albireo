// CLI の有無とログインの有無（エージェントの選択肢と接続先の画面に出す）。
// Pleiad の core/backends/agents.mjs（入れ方）・antigravity.mjs / devin.mjs / grok.mjs（ログインの見分け）に合わせる。
// 鍵もトークンの中身も読まない・返さない（ログインしているかどうかだけ）。
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLI_KINDS, type AgentCliInfo, type AgentKind, type AgentLoginStatus } from '@shared/agent';
import { findCli } from './claude-path';

const home = () => process.env.USERPROFILE || process.env.HOME || homedir();

const INSTALL: Partial<Record<AgentKind, { url: string; command?: string }>> = {
  'claude-code': {
    url: 'https://code.claude.com/docs/en/setup',
    command: process.platform === 'win32' ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash',
  },
  codex: {
    url: 'https://developers.openai.com/codex/cli/',
    command: process.platform === 'win32' ? undefined : 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
  },
  opencode: { url: 'https://opencode.ai/docs/' },
  antigravity: { url: 'https://antigravity.google/docs/cli/install/' },
  devin: { url: 'https://docs.devin.ai/cli' },
  grok: { url: 'https://x.ai/cli' },
};

const LOGIN_COMMAND: Partial<Record<AgentKind, string>> = {
  'claude-code': 'claude', antigravity: 'agy', devin: 'devin auth login', grok: 'grok login',
};

interface RunResult { ran: boolean; code: number | null; out: string; err: string }

function runCapture(file: string, args: string[], timeoutMs: number): Promise<RunResult> {
  return new Promise(resolve => {
    let out = '', err = '', settled = false;
    let child: ReturnType<typeof spawn>;
    const finish = (ran: boolean, code: number | null) => {
      if (settled) return; settled = true; clearTimeout(timer);
      resolve({ ran, code, out, err });
    };
    const timer = setTimeout(() => { try { child?.kill(); } catch { /* 既に終わっている */ } finish(false, null); }, timeoutMs);
    try {
      child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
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
  if (process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_CODE_OAUTH_TOKEN) return { loggedIn: true, account: null };
  const h = home();
  const cred = readJson(join(h, '.claude', '.credentials.json')) as { claudeAiOauth?: { accessToken?: string; refreshToken?: string } } | null;
  if (cred?.claudeAiOauth?.accessToken || cred?.claudeAiOauth?.refreshToken) return { loggedIn: true, account: null };
  const cfg = readJson(join(h, '.claude.json')) as { oauthAccount?: { emailAddress?: string; accountUuid?: string } } | null;
  if (cfg?.oauthAccount?.emailAddress || cfg?.oauthAccount?.accountUuid) return { loggedIn: true, account: cfg.oauthAccount.emailAddress ?? null };
  return { loggedIn: false, ...(process.platform === 'darwin' ? { unconfirmed: true } : {}) };
}

// Antigravity：`agy models` が通るか。未ログインは「Please sign in」で落ちる（Pleiad の auth.status と同じ）。
async function antigravityLogin(file: string): Promise<AgentLoginStatus> {
  const dir = mkdtempSync(join(tmpdir(), 'albireo-agy-'));
  try {
    const r = await runCapture(file, ['--log-file', join(dir, 'agy.log'), 'models'], 8_000);
    if (!r.ran) return { loggedIn: false, unconfirmed: true };
    const text = `${r.out}\n${r.err}`;
    if (/sign in|not logged in|login|authenticate/i.test(text)) return { loggedIn: false };
    if (r.code === 0 && r.out.trim()) return { loggedIn: true, account: null };
    return { loggedIn: false, unconfirmed: true };
  } finally { try { rmSync(dir, { recursive: true, force: true }); } catch { /* 消せなくても続ける */ } }
}

// Devin：`devin auth status`（JSON の authenticated か「Logged in」の文）。
async function devinLogin(file: string): Promise<AgentLoginStatus> {
  const r = await runCapture(file, ['auth', 'status'], 8_000);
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
async function grokLogin(file: string): Promise<AgentLoginStatus> {
  if (process.env.XAI_API_KEY) return { loggedIn: true, account: null };
  const dir = process.env.GROK_HOME || join(home(), '.grok');
  const auth = readJson(join(dir, 'auth.json'));
  if (auth && typeof auth === 'object' && !Array.isArray(auth) && Object.keys(auth).length) return { loggedIn: true, account: null };
  const r = await runCapture(file, ['models'], 8_000);
  if (!r.ran) return { loggedIn: false, unconfirmed: true };
  const text = `${r.out}\n${r.err}`;
  return { loggedIn: r.code === 0 && !/not authenticated/i.test(text) };
}

const cache = new Map<AgentKind, { at: number; value: AgentCliInfo }>();
const TTL = 20_000;

async function inspect(kind: (typeof CLI_KINDS)[number]): Promise<AgentCliInfo> {
  const file = findCli(kind);
  const install = INSTALL[kind];
  const base: AgentCliInfo = {
    installed: !!file,
    ...(install?.url ? { installUrl: install.url } : {}),
    ...(install?.command ? { installCommand: install.command } : {}),
    ...(LOGIN_COMMAND[kind] ? { loginCommand: LOGIN_COMMAND[kind] } : {}),
  };
  if (!file || !LOGIN_COMMAND[kind]) return base;
  const login = kind === 'claude-code' ? claudeLogin()
    : kind === 'antigravity' ? await antigravityLogin(file)
    : kind === 'devin' ? await devinLogin(file)
    : await grokLogin(file);
  return { ...base, login };
}

export async function cliInfos({ refresh = false }: { refresh?: boolean } = {}): Promise<Partial<Record<AgentKind, AgentCliInfo>>> {
  const now = Date.now();
  const entries = await Promise.all(CLI_KINDS.map(async kind => {
    const hit = cache.get(kind);
    if (!refresh && hit && now - hit.at < TTL) return [kind, hit.value] as const;
    const value = await inspect(kind).catch((): AgentCliInfo => ({ installed: false }));
    cache.set(kind, { at: Date.now(), value });
    return [kind, value] as const;
  }));
  return Object.fromEntries(entries);
}

/** 試験用：控えを捨てる */
export function clearCliCache(): void { cache.clear(); }
