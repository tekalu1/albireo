// 後補正に使う小さな LLM の呼び出し。OpenAI 互換（Fireworks など）と Anthropic の Messages API に対応。
// 計測ハーネス tests/bench/voice/llm.mjs と同じ形。上限（出力トークン・待ち時間）は呼ぶ側が台帳
// （src/shared/execution-limits.ts）の値で渡す。鍵の値はログにもエラーの文にも入れない。

/**
 * reasoningEffort: OpenAI 互換の推論モデルで推論を切る（'none' など）。指定しないと maxTokens を全部推論に使って
 * 本文が空で返ることがある（Fireworks の deepseek-v4p1-flash で実測）。知らない接続先に渡すと 400 になり得るので、
 * 呼ぶ側（postcorrect.ts）が Fireworks のときだけ渡す。
 * @param {{ provider?: 'openai' | 'anthropic', baseUrl: string, model: string, apiKey?: string, maxTokens: number, timeoutMs: number, temperature?: number, reasoningEffort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' }} config
 */
export function createLlm({ provider = 'openai', baseUrl, model, apiKey, maxTokens, timeoutMs, temperature = 0, reasoningEffort }) {
  if (!baseUrl || !model) throw new Error('llm には baseUrl と model が要る');
  if (!(maxTokens > 0) || !(timeoutMs > 0)) throw new Error('llm には maxTokens と timeoutMs が要る');
  const root = String(baseUrl).replace(/\/+$/, '');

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
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey ?? '', 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model, max_tokens: maxTokens, temperature, system, messages: [{ role: 'user', content: user }] }),
      });
    } else {
      res = await fetch(`${root}/chat/completions`, {
        method: 'POST', signal: sig,
        headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({
          model, temperature, max_tokens: maxTokens,
          ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),   // 推論モデルで本文が空にならないように切る
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        }),
      });
    }
    const body = await res.text();
    if (!res.ok) throw Object.assign(new Error(`LLM が ${res.status}`), { code: 'http', status: res.status });
    let json;
    try { json = JSON.parse(body); } catch { throw Object.assign(new Error('LLM の応答が JSON でない'), { code: 'parse' }); }
    const text = provider === 'anthropic'
      ? (json.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('')
      : (json.choices?.[0]?.message?.content ?? '');
    return { text: String(text ?? ''), ms: performance.now() - started, usage: json.usage ?? null };
  }

  return { complete, provider, model, timeoutMs };
}
