import { decide } from '../fast/decision';

export const VOICE_END_MODEL = 'cloudflare/clef-omni';
export const VOICE_END_QUESTION = '発話が完結し、続きを待たずに送れるか？';
const YES_AT = 0.5;

type DecisionResponse = { answers?: { done?: { type?: string; noul?: unknown } } };

/** 無音で区切られた文字起こしが言い切りかを 1 回聞く。鍵なし・失敗・期限切れ・壊れた応答は false（従来の待ち） */
export async function judgeVoiceEnd(text: string, key: string | typeof decide | undefined, signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const transcript = text.trim();
  if (!key || !transcript) return false;
  try {
    const ask = typeof key === 'function' ? key : decide;
    const response = await ask({
      model: VOICE_END_MODEL,
      state: [{ type: 'text', text: transcript }],
      questions: {
        done: { type: 'noul', instructions: VOICE_END_QUESTION, criteria: { true: 'Yes', false: 'No' } },
      },
    }, { signal, key: typeof key === 'string' ? key : undefined, fetchImpl });
    if (!response.ok) return false;
    const { answers } = response.json as DecisionResponse;
    const answer = answers?.done;
    const p = answer?.noul;
    return answer?.type === 'noul' && typeof p === 'number' && Number.isFinite(p) && p >= 0 && p <= 1 && p >= YES_AT;
  } catch {
    return false;
  }
}
