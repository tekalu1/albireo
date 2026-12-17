// LLM 後補正（音声認識の確定テキストを、短い文脈と小さなヒントを添えて小さな LLM に 1 回だけ見せて直す）。
// 計測ハーネス tests/bench/voice/correction.mjs と同じ規則・同じ歯止め。設計は「LLM だけ＋短い文脈＋任意の小さなヒント」。
// 歯止めは 3 つ:
//   1) 指示で「確信が無ければ 1 文字も変えない」「ヒントは当てはまるときだけ使う」と縛る
//   2) 返事が生の文と大きく違う（編集距離・長さ）なら捨てて生の文を使う（guardCorrection）
//   3) 失敗・時間切れ・中止なら生の文のまま返す（呼び出し側を壊さない）

export const HINT_LIMIT = 30;       // ヒントは自動で拾えるものだけ、最大 30 語
const DEFAULT_MAX_EDIT_RATIO = 0.6; // 生の文の文字数に対して、変えてよい文字の割合の上限
const DEFAULT_MIN_LENGTH_RATIO = 0.5;
const DEFAULT_MAX_LENGTH_RATIO = 2;

const SYSTEM_JA = `あなたは音声認識の結果を校正する係です。入力は音声認識（STT）が書き起こした 1 文で、聞き間違いや同音異義語の誤変換が含まれていることがあります。
規則:
1. 聞き間違い・誤変換だと明らかに分かる語（固有名詞・アプリ名・人名・技術用語・同音異義語）だけを、文脈に合うように直す。
2. 確信が持てないときは 1 文字も変えず、入力をそのまま返す。
3. 直す必要がない文は、そのまま返す。
4. 内容・意味・語順は変えない。句読点は最小限にする。
5. 出力は直した文だけ。説明・前置き・引用符は付けない。
6. 「ヒント」の語はこの環境に実在する名前・用語の候補。文脈に当てはまるときだけ正しい表記として使い、当てはまらない語を無理に使わない。`;

const SYSTEM_EN = `You proofread speech recognition (STT) transcripts. The input is one sentence transcribed by STT and may contain misheard words or homophone errors.
Rules:
1. Fix only words that are clearly misheard (proper nouns, app names, technical terms, homophones) so they fit the context.
2. If you are not confident, do not change a single character; return the input as is.
3. If nothing needs fixing, return it unchanged.
4. Do not change the meaning, content, or word order. Keep punctuation changes minimal.
5. Output only the corrected sentence. No explanation, preamble, or quotes.
6. Words under "Hints" are candidate names or terms that exist in this environment. Use one as the correct spelling only when it fits the context; never force a hint that does not fit.`;

/** 比較のための正規化（NFKC・小文字化・空白・句読点・記号を除く） */
export function normalizeText(text) {
  return String(text ?? '').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, '');
}

/** 編集距離（レーベンシュタイン）。a・b は文字の配列 */
export function editDistance(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  let cur = new Array(n + 1);
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

/** LLM に渡すプロンプトを作る。文脈は workspace / screen / recent の短い文字列だけ（会話全体は渡さない） */
/** @param {{ text?: string, lang?: string, context?: Record<string, string>, hints?: string[] }} [input] */
export function buildPrompt({ text = '', lang = 'ja', context = {}, hints = [] } = {}) {
  const terms = (hints ?? []).map(h => String(h).trim()).filter(Boolean).slice(0, HINT_LIMIT);
  const ctx = [];
  if (context.workspace) ctx.push(lang === 'en' ? `- Workspace: ${context.workspace}` : `- いまの作業場: ${context.workspace}`);
  if (context.screen) ctx.push(lang === 'en' ? `- Open screen: ${context.screen}` : `- 開いている画面: ${context.screen}`);
  if (context.recent) ctx.push(lang === 'en' ? `- Recent conversation: ${context.recent}` : `- 直近の会話: ${context.recent}`);
  if (lang === 'en') {
    const parts = [];
    if (ctx.length) parts.push('Context:\n' + ctx.join('\n'));
    if (terms.length) parts.push('Hints: ' + terms.join(' / '));
    parts.push('Transcript:\n' + text);
    return { system: SYSTEM_EN, user: parts.join('\n\n') };
  }
  const parts = [];
  if (ctx.length) parts.push('【文脈】\n' + ctx.join('\n'));
  if (terms.length) parts.push('【ヒント】\n' + terms.join(' / '));
  parts.push('【音声認識の結果】\n' + text);
  return { system: SYSTEM_JA, user: parts.join('\n') };
}

/** LLM の返事から直した文だけを取り出す（ラベル・囲みの引用符・余分な行を外す） */
export function cleanOutput(raw) {
  let s = String(raw ?? '').trim();
  s = s.replace(/^(?:修正後|校正後|訂正後|直した文|出力|回答|Corrected|Output|Answer)\s*[:：]\s*/i, '');
  const pairs = [['「', '」'], ['『', '』'], ['“', '”'], ['"', '"'], ["'", "'"], ['`', '`']];
  for (let changed = true; changed;) {
    changed = false;
    for (const [a, b] of pairs) {
      if (s.length >= a.length + b.length && s.startsWith(a) && s.endsWith(b)) {
        s = s.slice(a.length, s.length - b.length).trim();
        changed = true;
      }
    }
  }
  const lines = s.split('\n').map(l => l.trim()).filter(Boolean);
  if (lines.length > 1) s = lines[0];
  return s.trim();
}

/**
 * 歯止め: 生の文と直した文を比べ、採否を決める。
 * 句読点・空白だけの違いは「同じ」とみなす（このときは生の文をそのまま使う）。
 * @param {string} raw
 * @param {string} corrected
 * @param {{ maxEditRatio?: number, minLengthRatio?: number, maxLengthRatio?: number }} [options]
 */
export function guardCorrection(raw, corrected, { maxEditRatio = DEFAULT_MAX_EDIT_RATIO, minLengthRatio = DEFAULT_MIN_LENGTH_RATIO, maxLengthRatio = DEFAULT_MAX_LENGTH_RATIO } = {}) {
  const r = normalizeText(raw);
  const c = normalizeText(corrected);
  if (!c) return { accepted: false, reason: 'empty', edits: 0, ratio: 0 };
  if (r === c) return { accepted: true, reason: 'same', edits: 0, ratio: 0 };
  const edits = editDistance(Array.from(r), Array.from(c));
  const ratio = edits / Math.max(1, r.length);
  if (ratio > maxEditRatio) return { accepted: false, reason: 'too-different', edits, ratio };
  const lenRatio = c.length / Math.max(1, r.length);
  if (lenRatio < minLengthRatio || lenRatio > maxLengthRatio) return { accepted: false, reason: 'length', edits, ratio };
  return { accepted: true, reason: 'changed', edits, ratio };
}

/**
 * 1 文を後補正する。戻り値の text が最終テキスト（失敗・却下なら生の文のまま）。
 * signal で中止できる（先読みのキャンセル）。中止・時間切れは例外にせず reason で返す。
 * @param {{ complete: (req: { system: string, user: string, signal?: AbortSignal }) => Promise<{ text: string, ms: number, usage?: unknown }> }} llm
 * @param {{ text?: string, lang?: string, context?: Record<string, string>, hints?: string[], guard?: { maxEditRatio?: number, minLengthRatio?: number, maxLengthRatio?: number }, signal?: AbortSignal }} [input]
 */
export async function correctText(llm, { text = '', lang = 'ja', context, hints, guard, signal } = {}) {
  const raw = String(text ?? '').trim();
  if (!raw) return { text: raw, raw, changed: false, accepted: false, reason: 'empty-raw', ms: 0, usage: null };
  const { system, user } = buildPrompt({ text: raw, lang, context, hints });
  const started = performance.now();
  try {
    const res = await llm.complete({ system, user, signal });
    const proposed = cleanOutput(res.text);
    const g = guardCorrection(raw, proposed, guard);
    const base = { raw, ms: res.ms, usage: res.usage ?? null, edits: g.edits, ratio: g.ratio };
    if (!g.accepted) return { ...base, text: raw, changed: false, accepted: false, reason: g.reason, proposed };
    if (g.reason === 'same') return { ...base, text: raw, changed: false, accepted: true, reason: 'same' };
    return { ...base, text: proposed, changed: true, accepted: true, reason: 'changed' };
  } catch (error) {
    const reason = error?.name === 'AbortError' ? 'aborted' : error?.name === 'TimeoutError' ? 'timeout' : 'error';
    return { text: raw, raw, changed: false, accepted: false, reason, ms: performance.now() - started, usage: null, error: String(error?.message ?? error).slice(0, 120) };
  }
}
