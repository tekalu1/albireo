// 文字起こしの後補正（LLM）を listen() に渡す形にする。
// 鍵（FIREWORKS_API_KEY）が無い・設定で切っているとき（既定はオフ）は undefined を返し、生の文字起こしのまま使う。
// 送るのは音声ではなく、確定したテキストと短い文脈・ヒントだけ。会話全体は送らない。
// モデルは設定の Fireworks の接続先（既定のエージェントの欄）に従う。Nexus の鍵では組み込みの既定モデルが
// 403 で拒まれることがある（実測 2026-12-18）ので、ユーザーが選んだモデル（例: Nexus ルーター）を使う。
import { DEFAULT_AGENT, defaultFireworks, type AgentProfile } from '@shared/agent';
import { CORRECTION_MAX_TOKENS, CORRECTION_TIMEOUT_MS } from '@shared/execution-limits';
import type { Lang } from '@shared/settings';
import { getSecret } from '../store/secrets';
import { correctText } from './correction.mjs';
import { createCorrector } from './corrector.mjs';
import { createLlm } from './llm.mjs';

// 短い文脈とヒント（最大 30 語まで。辞書の管理はしない。当てはまるときだけ使われる）
const CONTEXT = Object.freeze({ workspace: 'Albireo（音声で PC を操作するデスクトップアプリ）' });
const HINTS = Object.freeze(['Albireo', 'Pleiad', 'GitHub']);

export function createPostCorrector(lang: Lang, enabled: boolean, agents: AgentProfile[] = []) {
  if (!enabled) return undefined;
  const profile = defaultFireworks(agents);
  const baseUrl = profile.baseUrl || DEFAULT_AGENT.baseUrl;
  let key: string | undefined;
  try { key = getSecret(profile.secretRef ?? DEFAULT_AGENT.secretRef ?? 'FIREWORKS_API_KEY'); } catch { key = undefined; }   // 秘密の置き場が読めなければ後補正はしない
  if (!key || !baseUrl) return undefined;
  const llm = createLlm({
    baseUrl, model: profile.model || DEFAULT_AGENT.model, apiKey: key,
    maxTokens: CORRECTION_MAX_TOKENS, timeoutMs: CORRECTION_TIMEOUT_MS,
    // Fireworks の既定モデル（deepseek-v4p1-flash）は推論モデル。切らないと出力トークンを全部推論に使って本文が空で返る（実測）
    ...(baseUrl.includes('fireworks.ai') ? { reasoningEffort: 'none' as const } : {}),
  });
  return createCorrector({
    correct: (text: string, { signal }: { signal?: AbortSignal } = {}) =>
      correctText(llm, { text, lang, context: CONTEXT, hints: [...HINTS], signal }),
  });
}
