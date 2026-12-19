import { JUDGE_TIMEOUT_MS } from '@shared/execution-limits';

export const VOICE_END_MODEL = 'cloudflare/clef-omni';
export const VOICE_END_QUESTION = '発話が完結し、続きを待たずに送れるか？';
const YES_AT = 0.5;

type DecisionResponse = { answers?: { done?: { type?: string; noul?: unknown } } };

/** 無音で区切られた文字起こしが言い切りかを 1 回聞く。鍵なし・失敗・期限切れ・壊れた応答は false（従来の待ち） */
export async function judgeVoiceEnd(text: string, key: string | undefined, signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const transcript = text.trim();
  if (!key || !transcript) return false;
  try {
    const response = await fetchImpl('https://openrouter.ai/api/alpha/decisions', {
      method: 'POST', redirect: 'error',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(JUDGE_TIMEOUT_MS)])
        : AbortSignal.timeout(JUDGE_TIMEOUT_MS),
      body: JSON.stringify({
        model: VOICE_END_MODEL,
        state: [{ type: 'text', text: transcript }],
        questions: {
          done: { type: 'noul', instructions: VOICE_END_QUESTION, criteria: { true: 'Yes', false: 'No' } },
        },
      }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return false;
    }
    const { answers } = await response.json() as DecisionResponse;
    const answer = answers?.done;
    const p = answer?.noul;
    return answer?.type === 'noul' && typeof p === 'number' && Number.isFinite(p) && p >= 0 && p <= 1 && p >= YES_AT;
  } catch {
    return false;
  }
}
