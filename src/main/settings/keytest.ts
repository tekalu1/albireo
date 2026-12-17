// 鍵を試す（設定の「試す」・オンボーディングの「確かめる」）。持ち主：単位 F。
// 鍵の値はログにもエラーの文にも入れない。返すのは ok と、どこで落ちたか（key・model・net）だけ。
import type { KeyTestResult, SecretName } from '@shared/settings';
import { connectionIssue, modelRefused, probeModel } from '@shared/agent';
import { CHECK_TIMEOUT_MS } from '@shared/execution-limits';

type Provider = {
  /** 鍵が通るかを見る（軽い GET） */
  key: (k: string) => Promise<Response>;
  /** モデルが使えるかを見る */
  model?: (k: string, model: string) => Promise<Response>;
};

const bearer = (k: string) => ({ Authorization: `Bearer ${k}` });
const get = (url: string, headers: Record<string, string>) => fetch(url, { headers, signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
/** 1 字だけ返させる（料金はほぼかからない） */
const tinyChat = (url: string, headers: Record<string, string>, model: string) =>
  fetch(url, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }),
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
  });

const anthropic = (k: string) => ({ 'x-api-key': k, 'anthropic-version': '2023-06-01' });

export const PROVIDERS: Record<string, Provider> = {
  FIREWORKS_API_KEY: {
    key: (k) => get('https://api.fireworks.ai/inference/v1/models', bearer(k)),
    model: (k, m) => tinyChat('https://api.fireworks.ai/inference/v1/chat/completions', bearer(k), m),
  },
  OPENROUTER_API_KEY: {
    key: (k) => get('https://openrouter.ai/api/v1/key', bearer(k)),
    model: (k, m) => tinyChat('https://openrouter.ai/api/v1/chat/completions', bearer(k), m),
  },
  OPENAI_API_KEY: {
    key: (k) => get('https://api.openai.com/v1/models', bearer(k)),
    model: (k, m) => get(`https://api.openai.com/v1/models/${encodeURIComponent(m)}`, bearer(k)),
  },
  ANTHROPIC_API_KEY: {
    key: (k) => get('https://api.anthropic.com/v1/models', anthropic(k)),
    model: (k, m) => get(`https://api.anthropic.com/v1/models/${encodeURIComponent(m)}`, anthropic(k)),
  },
};

/** HTTP の状態を、人に見せる 3 つの理由に分ける */
export function classify(status: number, stage: 'key' | 'model'): KeyTestResult['error'] | null {
  if (status >= 200 && status < 300) return null;
  if (status === 401) return 'key';
  if (status === 403) return stage;
  if (stage === 'model' && (status === 400 || status === 404 || status === 422)) return 'model';
  return 'net';
}

export async function testKey(name: SecretName, value: string | undefined, model?: string): Promise<KeyTestResult & { model?: string }> {
  const p = PROVIDERS[name];
  if (!p) return { ok: false, error: 'net', detail: `unknown provider for ${name}` };
  if (!value) return { ok: false, error: 'key', detail: 'no key' };
  const t0 = Date.now();
  try {
    const r1 = await p.key(value);
    const body = r1.ok ? (await r1.body?.cancel(), '') : await r1.text().catch(() => '');
    const e1 = classify(r1.status, 'key');
    const issue = connectionIssue(name, r1.status, body);
    if (e1) return { ok: false, error: e1, ...(issue && { issue }), detail: `key HTTP ${r1.status}` };
    if (model && p.model) {
      // 速さはモデルの応答だけを測る（画面の「0.38 秒」）
      const t1 = Date.now();
      const send = p.model;
      const r2 = await probeModel(name, model, async candidate => {
        const response = await send(value, candidate);
        if (response.ok) { await response.body?.cancel(); return { status: response.status, body: '' }; }
        return { status: response.status, body: await response.text().catch(() => '') };
      });
      // モデルを断られた（param: model）なら model、アカウントの停止なら issue を添える（画面は HTTP の番号から推さない）
      const issue = connectionIssue(name, r2.status, r2.body);
      const e2 = modelRefused(r2.status, r2.body) ? 'model' : classify(r2.status, 'model');
      if (e2) return { ok: false, error: e2, ...(issue && { issue }), detail: `model HTTP ${r2.status}` };
      return { ok: true, ms: Date.now() - t1, model: r2.model };
    }
    return { ok: true, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, error: 'net', detail: (e as Error).name };
  }
}
