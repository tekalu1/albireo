// 「STT エンジン ＋ LLM 後補正」の複合エンジン。transcribe は STT の読み → 後補正の順に通す。
// correctText は --stream の先読み（無音待ちの間に最後の途中結果を直しておく）からも呼ばれる。
import { createLlm } from '../llm.mjs';
import { correctText } from '../correction.mjs';

export function createCorrected({ name, stt, llm: llmConfig, context = {}, hints = [], guard = undefined }) {
  const llm = createLlm(llmConfig);
  const options = { context, hints, guard };

  async function transcribe(pcm, { language = 'ja' } = {}) {
    const raw = await stt.transcribe(pcm, { language });
    const c = await correctText(llm, { text: raw.text, lang: language, ...options });
    return { text: c.text, ms: raw.ms + c.ms, rawMs: raw.ms, llmMs: c.ms, raw: raw.text, correction: c };
  }

  function correct(text, { language = 'ja', signal } = {}) {
    return correctText(llm, { text, lang: language, ...options, signal });
  }

  async function close() {
    await stt.close();
  }

  return { name, transcribe, correctText: correct, close, corrected: true };
}
