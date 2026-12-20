import { z } from 'zod';
import { createHash } from 'node:crypto';
import { API_PROVIDERS, CLI_KINDS, DEFAULT_AGENT, defaultModels, isDefaultModel, probeModel, type AgentProfile } from '@shared/agent';
import { CHECK_TIMEOUT_MS } from '@shared/execution-limits';
import { loadSettings } from '../store/settings';
import { getSecret } from '../store/secrets';
import { AgentError, checkResponseError, modelId } from './turn';
import { endpointProfile } from './endpoint';
import type { Availability } from './routing';

/** 鍵の名前 → 組み込みの接続先の URL（Pleiad Agent の OpenAI 互換の口） */
const endpoints = new Map(Object.entries(API_PROVIDERS).map(([ref, { baseUrl }]) => [ref, baseUrl]));
/** Anthropic の一覧（/v1/models）だけは Anthropic の形の認証（x-api-key・anthropic-version）で読む */
const anthropicHeaders = (key: string) => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' });

function validUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) return false;
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  } catch { return false; }
}

const profileSchema = z.object({
  id: z.string().trim().min(1), kind: z.enum(['openai-compatible', ...CLI_KINDS]),
  label: z.string(), model: z.string().trim(), enabled: z.boolean(),
  level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  baseUrl: z.string().trim().refine(validUrl).optional(),
  secretRef: z.string().regex(/^[A-Z][A-Z0-9_]*_API_KEY$/).optional(),
  name: z.string().trim().max(60).optional(),
});

export function profiles(input: unknown): AgentProfile[] {
  const parsed = z.array(profileSchema).safeParse(input);
  if (!parsed.success || new Set(parsed.data.map(a => a.id)).size !== parsed.data.length) throw new AgentError('model');
  return parsed.data;
}

/** PC のログインで使える CLI の種類 */
export function loginKind(kind: AgentProfile['kind']): kind is (typeof CLI_KINDS)[number] {
  return (CLI_KINDS as readonly string[]).includes(kind);
}

/**
 * Pleiad Agent の接続先と鍵を決める（モデルは決めない）。接続先を指定しなかったときだけ、キーの種類から補う。
 * 独自の URL に組み込みの鍵を渡さない。組み込みの鍵なら URL はその接続先の口にそろえる（以前の保存の URL も読める）。
 * value は保存前の鍵を試すとき（カスタムの接続先・キーの入れ替えの確認）。
 */
function endpointOf(agent: AgentProfile, value?: string) {
  const parsed = profileSchema.safeParse(agent);
  if (!parsed.success) throw new AgentError('model');
  const profile = parsed.data;
  profile.baseUrl = profile.baseUrl?.replace(/\/+$/, '') || endpoints.get(profile.secretRef ?? DEFAULT_AGENT.secretRef!);
  if (!profile.baseUrl) throw new AgentError('net');
  const ref = profile.secretRef ?? refForUrl(profile.baseUrl);
  if (!ref) throw new AgentError('noKey');
  const endpoint = endpoints.get(ref);
  if (endpoint && new URL(endpoint).origin !== new URL(profile.baseUrl).origin) throw new AgentError('key');
  if (endpoint) profile.baseUrl = endpoint;
  const key = value ?? getSecret(ref);
  if (!key) throw new AgentError('noKey');
  profile.secretRef = ref;
  return { profile, key };
}

// CLI のエージェントは接続先がなければその PC のログインのまま、接続先があれば鍵でつなぐ。
// Pleiad Agent は接続先・鍵・モデルを決める。value は保存前の鍵を試すとき（カスタムの接続先・キーの入れ替えの確認）。
export async function connect(agent: AgentProfile, signal: AbortSignal, value?: string) {
  if (loginKind(agent.kind)) {
    const parsed = profileSchema.safeParse(agent);
    if (!parsed.success) throw new AgentError('model');
    const profile = parsed.data;
    if (!endpointProfile(profile)) {
      if (profile.secretRef || profile.baseUrl) throw new AgentError('model');
      return { profile: { ...profile, secretRef: undefined, baseUrl: undefined }, key: '' };
    }
    const connected = endpointOf(profile, value);
    if (!endpointProfile(connected.profile)) throw new AgentError('model');
    return connected;
  }
  const { profile, key } = endpointOf(agent, value);
  const model = modelId(profile.model);
  // 既定のモデルの候補を持つ接続先（Fireworks）は、この鍵で通ったものから使う（鍵の種類で使えるモデルが違う。
  // 断られたら sendChat が次の候補で送り直す）
  profile.model = defaultModels(profile.secretRef).length && isDefaultModel(profile.secretRef, model)
    ? knownModel(profile.secretRef!, key) ?? defaultModels(profile.secretRef)[0]
    : model || await discoverModel(profile, key, signal);
  return { profile, key };
}

/** 鍵（の hash）ごとの、既定のモデルの候補のうち通ったもの。保存しない（起動ごと・鍵の入れ替えごとに確かめ直す） */
const chosen = new Map<string, { keyId: string; model: string }>();

function knownModel(ref: string, key: string): string | undefined {
  const known = chosen.get(ref);
  return known?.keyId === keyId(key) ? known.model : undefined;
}

/** 既定のモデルの候補のうち、この鍵で通ったもの（確かめの結果・実際の回の結果）を覚える */
export function noteModel(ref: string | undefined, key: string, model: string) {
  if (ref && defaultModels(ref).includes(model)) chosen.set(ref, { keyId: keyId(key), model });
}

/**
 * 会話の要求を送る。既定のモデルのときは、接続先がモデルを断ったら（param: model）次の候補で同じ要求を送り直し、
 * 通ったものを覚える。人が選んだモデルはそのまま 1 回だけ送る（断られたら checkChat が refused にする）
 */
export async function sendChat(profile: AgentProfile, key: string, body: object, signal: AbortSignal): Promise<Response> {
  let response!: Response; // probeModel は少なくとも 1 回送る
  const result = await probeModel(profile.secretRef, profile.model, async model => {
    response = await fetch(profile.baseUrl + '/chat/completions', {
      method: 'POST', redirect: 'error', signal,
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, model }),
    });
    if (response.ok || !isDefaultModel(profile.secretRef, model)) return { status: response.status, body: '' };
    // 本文を読んだので、同じ中身の応答を作り直して返す（checkChat が読む）
    const text = await response.text().catch(() => '');
    response = new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers });
    return { status: response.status, body: text };
  });
  if (response.ok) noteModel(profile.secretRef, key, result.model);
  return response;
}

/** 接続先のモデルの一覧の要求（<baseUrl>/models。Anthropic は Anthropic の形の認証で、1 回で全部読む） */
function fetchModels(profile: AgentProfile, key: string, signal: AbortSignal) {
  const anthropic = profile.secretRef === 'ANTHROPIC_API_KEY';
  return fetch(profile.baseUrl! + '/models' + (anthropic ? '?limit=1000' : ''), {
    method: 'GET', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)]),
    headers: anthropic ? anthropicHeaders(key) : { Authorization: 'Bearer ' + key },
  });
}

const modelRows = z.array(z.object({
  id: z.string().min(1), created: z.number().optional(), created_at: z.string().optional(),
  shutdown_date: z.string().nullish(),
}).nullable().catch(null));
type ModelRow = NonNullable<z.infer<typeof modelRows>[number]>;
const created = (m: ModelRow) => m.created ?? (Date.parse(m.created_at ?? '') / 1000 || 0);

/**
 * /models の data から、選ぶ欄に出す ID の並び（絞らない）。新しいものから、同じ日付なら名前の順。重なりは 1 つにする。
 * 終了日の決まったもの（Anthropic の shutdown_date）だけ外す。読めない形なら空
 */
export function modelIds(data: unknown): string[] {
  const parsed = modelRows.safeParse(data);
  if (!parsed.success) return [];
  const rows = parsed.data.filter((m): m is ModelRow => m !== null && !m.shutdown_date);
  rows.sort((a, b) => created(b) - created(a) || a.id.localeCompare(b.id, 'en', { numeric: true }));
  return [...new Set(rows.map(m => m.id))];
}

/** Pleiad Agent の接続先のモデルの一覧（選ぶ欄）。読めなければ null（画面は ID を打つ） */
export async function providerModels(agent: AgentProfile, signal: AbortSignal, value?: string): Promise<string[] | null> {
  const { profile, key } = endpointOf(agent, value);
  const response = await fetchModels(profile, key, signal);
  if (!response.ok) { await response.body?.cancel(); return null; }
  const { data } = await response.json() as { data?: unknown };
  const ids = modelIds(data);
  return ids.length ? ids : null;
}

// モデル一覧は順不同。音声・画像・コード専用やプレビュー版は自動で選ばない（空のモデルで送るときだけ）。
async function discoverModel(profile: AgentProfile, key: string, signal: AbortSignal): Promise<string> {
  const ref = profile.secretRef;
  const router = ref === 'OPENROUTER_API_KEY';
  const anthropic = ref === 'ANTHROPIC_API_KEY';
  if (!router && !anthropic && ref !== 'OPENAI_API_KEY') throw new AgentError('model');
  try {
    const response = await fetchModels(profile, key, signal);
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
    const choices = modelRows.parse(data).filter((m): m is ModelRow => m !== null).filter(({ id, shutdown_date }) => {
      if (shutdown_date) return false;
      if (!router) return (anthropic ? claude : gpt).test(id);
      const [provider, name] = id.split('/');
      return (provider === 'anthropic' && claude.test(name)) || (provider === 'openai' && gpt.test(name));
    });
    choices.sort((a, b) => created(b) - created(a) || b.id.localeCompare(a.id, 'en', { numeric: true }));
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
const failed = new Map<string, { until: number; error: AgentError; keyId?: string; kind?: AgentProfile['kind'] }>();

function refForUrl(baseUrl: string): string | undefined {
  const origin = new URL(baseUrl).origin;
  return [...endpoints].find(([, url]) => new URL(url).origin === origin)?.[0];
}

/** 使用量・上限を数える単位。ログインは CLI ごと、接続先を選んだ行は鍵ごと */
export function account(profile: AgentProfile): string {
  if (profile.secretRef) return profile.secretRef;
  if (loginKind(profile.kind)) return profile.kind;
  if (!profile.baseUrl) return DEFAULT_AGENT.secretRef!;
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
  if (agents && !agents.some(a => account(a) === routerRef)) {
    const fast = loadSettings().fast;
    if (!fast?.enabled || fast.way !== 'openrouter') return;
  }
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

/** 振り分けの前に使用率の取り直しを待つ上限。遅いときは前の値のまま進み、取り直しは裏で続ける（回の始まりを待たせない） */
const ROUTER_USAGE_WAIT_MS = 150;
export async function refreshRouterUsageWithin(agents?: AgentProfile[]): Promise<void> {
  const pending = refreshRouterUsage(agents);
  // 判断にしか使わないキーの使用率は、今回の候補の選択には影響しない。
  if (agents && !agents.some(a => account(a) === routerRef)) {
    void pending.catch(() => {});
    return;
  }
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([pending, new Promise<void>(resolve => { timer = setTimeout(resolve, ROUTER_USAGE_WAIT_MS); timer.unref?.(); })]);
  } finally {
    if (timer) clearTimeout(timer);
  }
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
    failed.set(profile.id, { until, error, keyId: key ? keyId(key) : undefined, kind: profile.secretRef ? undefined : profile.kind });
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

/** ログインが通った（CLI のエージェント）。その種類に付いている失敗の印を消し、次の依頼からまた候補に戻す */
export function retryKind(kind: AgentProfile['kind']) {
  for (const [id, entry] of failed) if (entry.kind === kind) failed.delete(id);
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
  try {
    await checkResponseError(profile, response);
  } catch (error) {
    // 覚えた既定のモデルが断られた（プランが替わったなど）。次の回で候補を確かめ直す
    if (error instanceof AgentError && error.reason === 'refused' && isDefaultModel(profile.secretRef, profile.model)) {
      chosen.delete(profile.secretRef!);
    }
    throw error;
  }
  if (response.status === 401) throw new AgentError('key');
  if (response.status === 402) throw new AgentError('limit');
  throw new AgentError(response.status >= 500 ? 'net' : 'model');
}
