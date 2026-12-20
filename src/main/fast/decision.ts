// 決定モデルを呼ぶ 1 か所の口。行き先（OpenRouter／この PC）はここでだけ分ける。
// 起動前・未準備のときに外部へ切り替えない。
import { connectionIssue } from '@shared/agent';
import { CHECK_TIMEOUT_MS, DECISION_RESPONSE_CHARS, JUDGE_TIMEOUT_MS } from '@shared/execution-limits';
import type { KeyTestResult } from '@shared/settings';
import { broadcast } from '../ipc/handle';
import { loadSettings } from '../store/settings';
import { getSecret } from '../store/secrets';

export const FAST_CHECK_MODEL = 'perplexity/pplx-decider-v1.2';
/** 項目の確率がこれ以上なら「はい」 */
export const YES_AT = 0.5;
export const OPENROUTER_DECISIONS_URL = 'https://openrouter.ai/api/alpha/decisions';

export interface DecisionPayload {
  model: string;
  state: unknown;
  questions: unknown;
}

export type DecisionResult =
  | { ok: true; json: unknown; ms: number }
  | { ok: false; reason: 'off' | 'no-key' | 'unavailable' | 'network' | 'timeout' | 'http' | 'bad_response'; status?: number };

export interface LocalDecisionRuntime {
  available?(): boolean;
  decide(payload: DecisionPayload, signal?: AbortSignal): Promise<DecisionResult>;
}

let localRuntime: LocalDecisionRuntime | undefined;
let issue: import('@shared/fast').FastOpenRouterIssue = null;
export const currentIssue = () => issue;
export function reportIssue(next: typeof issue) {
  if (next === issue) return;
  issue = next;
  broadcast('fast:openRouterIssue', issue);
}

/** 手元の実行系を差し込む口。渡せるのは 1 つだけ */
export function plugLocalDecisionRuntime(runtime: LocalDecisionRuntime | undefined): void {
  localRuntime = runtime;
}

/** 「レスポンスを速くする」が決定モデルに進むか。OpenRouter はキーがあるときだけ */
export function decisionAvailable(): boolean {
  const fast = loadSettings().fast;
  if (!fast?.enabled || !fast.way) return false;
  if (fast.way === 'local') return localRuntime?.available?.() ?? !!localRuntime;
  return fast.way === 'openrouter' && !!getSecret('OPENROUTER_API_KEY');
}

function timedOut(error: unknown) {
  const name = (error as Error | null)?.name;
  return name === 'TimeoutError' || name === 'AbortError';
}

async function openRouterDecision(payload: DecisionPayload, key: string, signal: AbortSignal | undefined,
  fetchImpl: typeof fetch, timeoutMs: number, tell = true): Promise<DecisionResult> {
  const started = Date.now();
  let response: Response;
  try {
    response = await fetchImpl(OPENROUTER_DECISIONS_URL, {
      method: 'POST', redirect: 'error',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
      body: JSON.stringify(payload),
    });
  } catch (error) {
    return { ok: false, reason: timedOut(error) ? 'timeout' : 'network' };
  }
  let text = '';
  try {
    text = await response.text();
  } catch (error) {
    if (response.ok) return { ok: false, reason: timedOut(error) ? 'timeout' : 'bad_response' };
  }
  if (text.length > DECISION_RESPONSE_CHARS) {
    if (response.ok) return { ok: false, reason: 'bad_response' };
    text = '';
  }
  if (!response.ok) {
    if (tell && response.status === 401) reportIssue('key');
    if (tell && response.status === 402) reportIssue(connectionIssue('OPENROUTER_API_KEY', response.status, text) ?? 'payment');
    return { ok: false, reason: 'http', status: response.status };
  }
  if (tell) reportIssue(null);
  try {
    return { ok: true, json: JSON.parse(text), ms: Date.now() - started };
  } catch {
    return { ok: false, reason: 'bad_response' };
  }
}

/**
 * 決定モデルに 1 回聞く。key を渡すのは鍵の確認と単体試験だけ（設定に関係なく OpenRouter で試す）。
 * 本体の利用は key を渡さず、設定の ON/OFF とやり方に従う。
 */
export async function decide(payload: DecisionPayload, { key, signal, fetchImpl = fetch, timeoutMs = JUDGE_TIMEOUT_MS }: {
  key?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
} = {}): Promise<DecisionResult> {
  if (key) return openRouterDecision(payload, key, signal, fetchImpl, timeoutMs, false);
  const fast = loadSettings().fast;
  if (!fast?.enabled || !fast.way) return { ok: false, reason: 'off' };
  if (fast.way === 'local') {
    const deadline = AbortSignal.timeout(timeoutMs);
    try {
      if (localRuntime) return await localRuntime.decide(payload, signal ? AbortSignal.any([signal, deadline]) : deadline);
    } catch { /* 従来の待ちに戻す */ }
    return { ok: false, reason: 'unavailable' };
  }
  if (fast.way !== 'openrouter') return { ok: false, reason: 'off' };
  const stored = getSecret('OPENROUTER_API_KEY');
  if (!stored) return { ok: false, reason: 'no-key' };
  return openRouterDecision(payload, stored, signal, fetchImpl, timeoutMs);
}

/** OpenRouter のキーを decisions の口で試す（chat completions では見ない）。返り値は従来の鍵の確認と同じ形 */
export async function testFastOpenRouterKey(value: string | undefined, fetchImpl: typeof fetch = fetch): Promise<KeyTestResult> {
  if (!value) return { ok: false, error: 'key', detail: 'no key' };
  const result = await decide({
    model: FAST_CHECK_MODEL,
    state: [{ type: 'text', text: 'Check the connection.' }],
    questions: { done: { type: 'noul', instructions: 'Is this a connection check?', criteria: { true: 'Yes', false: 'No' } } },
  }, { key: value, fetchImpl, timeoutMs: CHECK_TIMEOUT_MS });
  if (result.ok) {
    const answer = (result.json as { answers?: { done?: { type?: string; noul?: unknown } } })?.answers?.done;
    if (answer?.type === 'noul' && typeof answer.noul === 'number') return { ok: true, ms: result.ms };
    return { ok: false, error: 'model', detail: 'bad decisions response' };
  }
  if (result.status === 401) return { ok: false, error: 'key', detail: 'decisions HTTP 401' };
  if (result.status === 402) return { ok: false, error: 'net', issue: 'payment', detail: 'decisions HTTP 402' };
  if (result.status === 403 || result.status === 412) {
    return { ok: false, error: 'net', issue: result.status === 412 ? 'billing' : 'plan', detail: `decisions HTTP ${result.status}` };
  }
  if (result.status === 400 || result.status === 404 || result.status === 422) return { ok: false, error: 'model', detail: `decisions HTTP ${result.status}` };
  return { ok: false, error: 'net', detail: result.status ? `decisions HTTP ${result.status}` : result.reason };
}
