// 後補正に使う小さな LLM の呼び出し。OpenAI 互換（Fireworks・OpenRouter・OpenAI など）と Anthropic の Messages API に対応。
// 鍵は環境変数（apiKeyEnv）から読む。値はログにもレポートにも出さない。

const DEFAULT_MAX_TOKENS = 128;
const DEFAULT_TIMEOUT_MS = 800;

/**
 * reasoningEffort: OpenAI 互換の推論モデル（deepseek-v4p1-flash など）で推論を切る。
 * 指定しないと maxTokens を全部推論に使って本文が空で返ることがある（Fireworks で実測）。
 * @param {{ provider?: 'openai' | 'anthropic', baseUrl?: string, model?: string, apiKey?: string, apiKeyEnv?: string, maxTokens?: number, timeoutMs?: number, temperature?: number, reasoningEffort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' }} [config]
 */
export function createLlm({ provider = 'openai', baseUrl = '', model = '', apiKey, apiKeyEnv, maxTokens = DEFAULT_MAX_TOKENS, timeoutMs = DEFAULT_TIMEOUT_MS, temperature = 0, reasoningEffort } = {}) {
  const key = apiKey ?? (apiKeyEnv ? process.env[apiKeyEnv] : undefined);
  if (apiKeyEnv && !key) throw new Error(`環境変数 ${apiKeyEnv} が無い（後補正の LLM の鍵。不要なら apiKeyEnv を外す）`);
  if (!baseUrl || !model) throw new Error('llm には baseUrl と model が要る');
  const root = baseUrl.replace(/\/+$/, '');

  /** 1 回の補正呼び出し。signal で中止できる（先読みのキャンセル）。timeoutMs を超えたら TimeoutError で失敗する */
  /** @param {{ system?: string, user?: string, signal?: AbortSignal }} [req] */
  async function complete({ system = '', user = '', signal } = {}) {
    const started = performance.now();
    const timeout = AbortSignal.timeout(timeoutMs);
    const sig = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let res;
    if (provider === 'anthropic') {
      res = await fetch(`${root}/messages`, {
        method: 'POST', signal: sig,
        headers: { 'content-type': 'application/json', 'x-api-key': key ?? '', 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model, max_tokens: maxTokens, temperature, system, messages: [{ role: 'user', content: user }] }),
      });
    } else {
      res = await fetch(`${root}/chat/completions`, {
        method: 'POST', signal: sig,
        headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({
          model, temperature, max_tokens: maxTokens,
          ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),   // 推論モデルで本文が空にならないように切る
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        }),
      });
    }
    const body = await res.text();
    if (!res.ok) throw Object.assign(new Error(`LLM が ${res.status}: ${body.slice(0, 200)}`), { code: 'http', status: res.status });
    let json;
    try { json = JSON.parse(body); } catch { throw Object.assign(new Error('LLM の応答が JSON でない'), { code: 'parse' }); }
    const text = provider === 'anthropic'
      ? (json.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('')
      : (json.choices?.[0]?.message?.content ?? '');
    return { text: String(text ?? ''), ms: performance.now() - started, usage: json.usage ?? null };
  }

  return { complete, provider, model, timeoutMs };
}
