import { z } from 'zod';
import { createHash } from 'node:crypto';
import { DEFAULT_AGENT, type AgentProfile } from '@shared/agent';
import { CHECK_TIMEOUT_MS } from '@shared/execution-limits';
import { getSecret } from '../store/secrets';
import { AgentError, checkResponseError, modelId } from './turn';
import type { Availability } from './routing';

const endpoints = new Map([
  ['FIREWORKS_API_KEY', DEFAULT_AGENT.baseUrl!],
  ['OPENAI_API_KEY', 'https://api.openai.com/v1'],
  ['ANTHROPIC_API_KEY', 'https://api.anthropic.com'],
  ['OPENROUTER_API_KEY', 'https://openrouter.ai/api/v1'],
]);

function validUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) return false;
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  } catch { return false; }
}

const profileSchema = z.object({
  id: z.string().trim().min(1), kind: z.enum(['fireworks', 'openai-compatible', 'claude-code', 'codex', 'opencode', 'antigravity', 'devin', 'grok']),
  label: z.string(), model: z.string().trim(), enabled: z.boolean(),
  level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  baseUrl: z.string().trim().refine(validUrl).optional(),
  secretRef: z.string().regex(/^[A-Z][A-Z0-9_]*_API_KEY$/).optional(),
  name: z.string().trim().max(60).optional(),
}).transform(profile => {
  // 専用の種類ができる前に設定画面から登録された組。
  if (profile.kind === 'openai-compatible') {
    if (profile.id === 'openai-codex' && profile.secretRef === 'OPENAI_API_KEY') profile.kind = 'codex';
    if (profile.id === 'openrouter-opencode' && profile.secretRef === 'OPENROUTER_API_KEY') profile.kind = 'opencode';
  }
  if (profile.kind === 'codex') profile.secretRef ??= 'OPENAI_API_KEY';
  if (profile.kind === 'opencode') profile.secretRef ??= 'OPENROUTER_API_KEY';
  return profile;
});

export function profiles(input: unknown): AgentProfile[] {
  const parsed = z.array(profileSchema).safeParse(input);
  if (!parsed.success || new Set(parsed.data.map(a => a.id)).size !== parsed.data.length) throw new AgentError('model');
  return parsed.data;
}

/** ログインだけで使うエージェント（鍵を持たない。CLI のログインをそのまま使う） */
export function loginKind(kind: AgentProfile['kind']): boolean {
  return kind === 'antigravity' || kind === 'devin' || kind === 'grok';
}

// 接続先を指定しなかったときだけ、キーの種類から補う。独自の URL に既定のキーを渡さない。
// value は保存前の鍵を試すとき（カスタムの接続先・キーの入れ替えの確認）。
export async function connect(agent: AgentProfile, signal: AbortSignal, value?: string) {
  const parsed = profileSchema.safeParse(agent);
  if (!parsed.success) throw new AgentError('model');
  const profile = parsed.data;
  if (loginKind(profile.kind)) return { profile: { ...profile, secretRef: undefined, baseUrl: undefined }, key: '' };
  if (profile.kind === 'claude-code' && !profile.secretRef && !profile.baseUrl) return { profile, key: '' };
  const builtin = profile.secretRef ? endpoints.has(profile.secretRef) : false;
  // 組み込みの接続先は、そのエージェントのものだけを使う（Codex は OpenAI、OpenCode は OpenRouter）。
  if (profile.kind === 'codex' && builtin && profile.secretRef !== 'OPENAI_API_KEY') throw new AgentError('key');
  if (profile.kind === 'opencode' && builtin && profile.secretRef !== 'OPENROUTER_API_KEY') throw new AgentError('key');
  // 独自の URL（カスタム）は鍵の名前が要る（組み込みの鍵を独自の URL に渡さない）。
  if (profile.kind === 'codex' || profile.kind === 'opencode') {
    if (profile.baseUrl && !profile.secretRef) throw new AgentError('key');
    if (!profile.baseUrl && !profile.secretRef) profile.secretRef = profile.kind === 'codex' ? 'OPENAI_API_KEY' : 'OPENROUTER_API_KEY';
  }
  const customUrl = !!profile.baseUrl && !builtin;
  profile.baseUrl = profile.baseUrl?.replace(/\/+$/, '') || endpoints.get(profile.secretRef ?? 'FIREWORKS_API_KEY');
  if (!profile.baseUrl) throw new AgentError('net');
  const ref = profile.secretRef ?? refForUrl(profile.baseUrl);
  if (!ref) throw new AgentError('noKey');
  const endpoint = endpoints.get(ref);
  if (endpoint && new URL(endpoint).origin !== new URL(profile.baseUrl).origin) throw new AgentError('key');
  if (!customUrl && (profile.kind === 'opencode' || profile.kind === 'codex') && endpoint) profile.baseUrl = endpoint;
  const key = value ?? getSecret(ref);
  if (!key) throw new AgentError('noKey');
  profile.secretRef = ref;
  profile.model = modelId(profile.model) || await discoverModel(profile, key, signal);
  return { profile, key };
}

// モデル一覧は順不同。音声・画像・コード専用やプレビュー版は自動で選ばない。
async function discoverModel(profile: AgentProfile, key: string, signal: AbortSignal): Promise<string> {
  const ref = profile.secretRef;
  const router = ref === 'OPENROUTER_API_KEY';
  const anthropic = ref === 'ANTHROPIC_API_KEY';
  if (!router && !anthropic && ref !== 'OPENAI_API_KEY') throw new AgentError('model');
  const base = profile.baseUrl!.replace(/\/v1$/, '');
  try {
    const response = await fetch(base + '/v1/models', {
      method: 'GET', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)]),
      headers: anthropic ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' } : { Authorization: 'Bearer ' + key },
    });
    readUsage(profile, response.headers);
    if (!response.ok) {
      await response.body?.cancel();
      if ([401, 403].includes(response.status)) throw new AgentError('key');
      if ([402, 429].includes(response.status)) throw new AgentError('limit');
      throw new AgentError('model');
    }
    const { data } = await response.json() as { data?: unknown };
    const gpt = /^gpt-\d+(?:\.\d+)*o?(?:-mini|-nano)?(?:-\d{4}-\d{2}-\d{2})?$/;
    const claude = /^claude-(?:opus|sonnet|haiku)-\d+(?:[.-]\d+)*$/;
    const choices = z.array(z.object({
      id: z.string(), created: z.number().optional(), created_at: z.string().optional(),
      shutdown_date: z.string().nullish(),
    }).nullable().catch(null)).parse(data).filter(m => m !== null).filter(({ id, shutdown_date }) => {
      if (shutdown_date) return false;
      if (!router) return (anthropic ? claude : gpt).test(id);
      const [provider, name] = id.split('/');
      return (provider === 'anthropic' && claude.test(name)) || (provider === 'openai' && gpt.test(name));
    });
    const date = (m: typeof choices[number]) => m.created ?? (Date.parse(m.created_at ?? '') / 1000 || 0);
    choices.sort((a, b) => date(b) - date(a) || b.id.localeCompare(a.id, 'en', { numeric: true }));
    if (choices.length) return choices[0].id;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof AgentError) throw error;
  }
  throw new AgentError('model');
}

// 使用量を取り直す間隔。Pleiad の web/usage-timing.mjs の REFRESH_MS と同じ。
const USAGE_REFRESH_MS = 5 * 60_000;
// 上限に当たった接続先を止めておく最短の時間。解除の時刻が分からない使用率の読みも同じ間だけ使う。Pleiad の core/slot-limits.mjs の MIN_HOLD_MS と同じ。
const MIN_HOLD_MS = 60_000;

type UsageWindow = { percent: number; until: number; keyId?: string };
const usage = new Map<string, Map<string, UsageWindow>>();
// until は上限のときだけ時刻。上限でない失敗（つながらない・鍵・モデル）は、Pleiad の振り分けの rejected と同じく、その依頼の間だけ覚える（startRequest で消す）。
const failed = new Map<string, { until: number; error: AgentError; keyId?: string }>();

function refForUrl(baseUrl: string): string | undefined {
  const origin = new URL(baseUrl).origin;
  return [...endpoints].find(([, url]) => new URL(url).origin === origin)?.[0];
}

export function account(profile: AgentProfile): string {
  if (profile.secretRef) return profile.secretRef;
  if (loginKind(profile.kind)) return profile.kind;
  if (profile.kind === 'opencode') return 'OPENROUTER_API_KEY';
  if (profile.kind === 'codex') return 'OPENAI_API_KEY';
  if (!profile.baseUrl) return profile.kind === 'claude-code' ? 'claude-code' : 'FIREWORKS_API_KEY';
  return (validUrl(profile.baseUrl) && refForUrl(profile.baseUrl)) || profile.id;
}

function keyId(key: string) {
  return createHash('sha256').update(key).digest('hex');
}

export function noteUsage(profile: AgentProfile | string, window: string, percent: number, until = Date.now() + MIN_HOLD_MS, key?: string) {
  if (!Number.isFinite(percent)) return;
  const ref = typeof profile === 'string' ? profile : account(profile);
  const windows = usage.get(ref) ?? new Map<string, UsageWindow>();
  windows.set(window, { percent: Math.max(0, Math.min(100, percent)), until, keyId: key ? keyId(key) : undefined });
  usage.set(ref, windows);
}

function weekly(ref: string): number | null {
  const week = usage.get(ref)?.get('seven_day');
  if (!week || week.until <= Date.now() || !week.keyId) return null;
  const key = getSecret(ref);
  if (!key || week.keyId !== keyId(key)) {
    usage.get(ref)?.delete('seven_day');
    return null;
  }
  // 切り上げると「飛ばす」の札だけ先に出てしまう。
  return Math.floor(week.percent);
}

const routerRef = 'OPENROUTER_API_KEY';
let lastRouterCheck: { id: string; until: number; pending: Promise<void> } | undefined;

// キーに設定した週ごとの上限だけを使う。月ごとの上限や組織全体の残高とは比較できない。
export async function refreshRouterUsage(agents?: AgentProfile[]): Promise<void> {
  if (agents && !agents.some(a => account(a) === routerRef)) return;
  const key = getSecret(routerRef);
  if (!key) return;
  const id = keyId(key);
  if (lastRouterCheck?.id === id && lastRouterCheck.until > Date.now()) return lastRouterCheck.pending;
  const until = Date.now() + USAGE_REFRESH_MS;
  const pending = (async () => {
    try {
      const response = await fetch(endpoints.get(routerRef) + '/key', {
        redirect: 'error', signal: AbortSignal.timeout(CHECK_TIMEOUT_MS), headers: { Authorization: 'Bearer ' + key },
      });
      if (!response.ok) { await response.body?.cancel(); return; }
      const { data } = z.object({ data: z.object({
        limit_reset: z.literal('weekly'), limit: z.number().positive(), limit_remaining: z.number().nullish(),
        include_byok_in_limit: z.boolean().optional(), usage_weekly: z.number().nonnegative().optional(),
      }) }).parse(await response.json());
      const spent = data.limit_remaining != null ? data.limit - data.limit_remaining :
        data.include_byok_in_limit ? undefined : data.usage_weekly;
      if (spent !== undefined && lastRouterCheck?.id === id) {
        noteUsage(routerRef, 'seven_day', 100 * spent / data.limit, until, key);
      }
    } catch { /* 使用率が読めない場合は不明のまま候補に残す */ }
  })();
  lastRouterCheck = { id, until, pending };
  return pending;
}

export async function weeklyUsage(agents: AgentProfile[]) {
  // 使用率の画面では、まだエージェントに割り当てていない鍵も対象。
  await refreshRouterUsage();
  const refs = new Set([...endpoints.keys(), ...agents.map(a => a.secretRef).filter((s): s is string => !!s)]);
  return Object.fromEntries([...refs].map(ref => [ref, weekly(ref)]));
}

export function availability(profile: AgentProfile, now = Date.now()): Availability {
  const ref = account(profile);
  const windows = usage.get(ref);
  if (windows?.has('seven_day')) weekly(ref);
  let percent = 0;
  windows?.forEach(({ until, percent: value, keyId: id }, window) => {
    if (window === 'limit' && id && id !== keyId(getSecret(ref) ?? '')) {
      windows.delete(window);
      return;
    }
    if (until > now) percent = Math.max(percent, value);
  });
  return { usage: percent, failed: !!recentFailure(profile, now) };
}

export function recentFailure(profile: AgentProfile, now = Date.now()): AgentError | undefined {
  const last = failed.get(profile.id);
  if (!last) return;
  if (last.until > now && (!last.keyId || last.keyId === keyId(getSecret(account(profile)) ?? ''))) return last.error;
  failed.delete(profile.id);
}

// 登録順と実際の試行順は異なる。全候補を飛ばす再送でも直前の失敗を先に伝える。
export function recentFailures(agents: AgentProfile[]) {
  const enabled = new Map(agents.filter(a => a.enabled).map(a => [a.id, a]));
  const errors: AgentError[] = [];
  for (const id of failed.keys()) {
    const agent = enabled.get(id);
    const error = agent && recentFailure(agent);
    if (error) errors.push(error);
  }
  return errors;
}

export function noteFailure(profile: AgentProfile, error: AgentError) {
  const limited = error.reason === 'limit';
  if (limited || ['net', 'model', 'key', 'billing'].includes(error.reason)) {
    const held = limited || error.reason === 'key' || error.reason === 'billing' || !!error.accountIssue;
    const key = held ? getSecret(account(profile)) : undefined;
    const until = limited ? Date.now() + MIN_HOLD_MS : Infinity;
    if (limited) noteUsage(profile, 'limit', 100, until, key);
    failed.delete(profile.id);
    failed.set(profile.id, { until, error, keyId: key ? keyId(key) : undefined });
  }
}

/**
 * 新しい依頼の始まり。つながらない・モデルの誤りは、Pleiad の振り分けの rejected と同じく次の依頼へ持ち越さない。
 * 上限は MIN_HOLD_MS の間、鍵・支払いの誤りは鍵が替わるか試し直しが通るまで残す（時間では外さない）。
 */
export function startRequest() {
  for (const [id, { error }] of failed) {
    if (error.reason === 'limit' || error.reason === 'key' || error.reason === 'billing' || error.accountIssue) continue;
    failed.delete(id);
  }
}

export function retry(profile: AgentProfile) {
  failed.delete(profile.id);
}

export function readUsage(profile: AgentProfile, headers: Headers) {
  for (const unit of ['requests', 'tokens']) {
    const limit = Number(headers.get('x-ratelimit-limit-' + unit));
    const remaining = headers.get('x-ratelimit-remaining-' + unit);
    if (limit > 0 && remaining !== null && Number.isFinite(Number(remaining))) {
      noteUsage(profile, unit, 100 * (limit - Number(remaining)) / limit);
    }
  }
  if (headers.get('x-ratelimit-over-limit') === 'yes') noteUsage(profile, 'limit', 100);
}

export async function checkChat(profile: AgentProfile, response: Response) {
  readUsage(profile, response.headers);
  if (response.ok) return;
  await checkResponseError(profile, response);
  if (response.status === 401) throw new AgentError('key');
  if (response.status === 402) throw new AgentError('limit');
  throw new AgentError(response.status >= 500 ? 'net' : 'model');
}
