// 計測ハーネスの文字起こし評価（CER・WER・完全一致）。
// 正解と認識結果を正規化してから、文字（CER）または語（WER）の編集距離を測る。
//   strict: NFKC・小文字化・空白・句読点・記号（Unicode の P・S）を除く。数字・かな・漢字はそのまま区別する
//   loose : strict に加えてカタカナをひらがなにし、長音「ー」を除く（イシュー / いしゅー / いしゅ を同じとみなす）
// 句読点は命令文の意味に関係ないので strict からも除く（モデルは「。」を付けて返すことが多い）。
// asr-ja-bench の strict / 表記揺れ許容（jacer）とまったく同じ規則ではない。比べるときは規則の差を意識すること。

/** 比較のための正規化。loose はカタカナ→ひらがな・長音の除去もする */
export function normalize(text, { loose = false } = {}) {
  let s = String(text ?? '').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, '');
  if (loose) s = s.replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/ー/g, '');
  return s;
}

/** 英語などの語の列（正規化して句読点・記号を空白に置き換える） */
export function words(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]/gu, ' ')
    .split(/\s+/u)
    .filter(Boolean);
}

/** 編集距離（レーベンシュタイン）。a・b は配列（文字の配列や語の配列） */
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

/**
 * 1 発話の採点。ref は正解、hyp は認識結果。
 * CER は正解の文字数で割る（空の正解は、結果も空なら 0、何か出たら 1）。
 */
export function scoreUtterance(ref, hyp, lang = 'ja') {
  const rS = Array.from(normalize(ref, { loose: false }));
  const hS = Array.from(normalize(hyp, { loose: false }));
  const rL = Array.from(normalize(ref, { loose: true }));
  const hL = Array.from(normalize(hyp, { loose: true }));
  const rW = words(ref);
  const hW = words(hyp);
  const editsStrict = editDistance(rS, hS);
  const editsLoose = editDistance(rL, hL);
  const editsWords = editDistance(rW, hW);
  const ratio = (edits, len, other) => (len ? edits / len : other ? 1 : 0);
  return {
    lang,
    cerStrict: ratio(editsStrict, rS.length, hS.length),
    cerLoose: ratio(editsLoose, rL.length, hL.length),
    wer: ratio(editsWords, rW.length, hW.length),
    editsStrict, refChars: rS.length,
    editsLoose, refLooseChars: rL.length,
    editsWords, refWords: rW.length,
    exactStrict: editsStrict === 0,
    exactLoose: editsLoose === 0,
  };
}

/**
 * 複数の発話の採点を集計する。CER は日本語の行だけで（英語の文字単位 CER は意味が薄いので）、WER は英語の行だけで出す。
 * 日本語の行が無ければ CER は全行で出す。CER・WER は正解の文字数（語数）で重み付けした合計（発話の長さに引きずられない）。
 */
export function summarize(rows) {
  const sum2 = (list, key) => list.reduce((n, r) => n + r[key], 0);
  const share = (edits, len) => (len ? edits / len : 0);
  const ja = rows.filter(r => r.lang === 'ja');
  const en = rows.filter(r => r.lang === 'en');
  const byCondition = {};
  for (const r of rows) {
    const c = r.condition ?? '';
    (byCondition[c] ??= []).push(r);
  }
  const pick = (list) => {
    const cer = list.some(r => r.lang === 'ja') ? list.filter(r => r.lang === 'ja') : list;
    return {
      n: list.length,
      nJa: list.filter(r => r.lang === 'ja').length,
      nEn: list.filter(r => r.lang === 'en').length,
      cerStrict: share(sum2(cer, 'editsStrict'), sum2(cer, 'refChars')),
      cerLoose: share(sum2(cer, 'editsLoose'), sum2(cer, 'refLooseChars')),
      exactStrict: cer.length ? cer.filter(r => r.exactStrict).length / cer.length : 0,
      exactLoose: cer.length ? cer.filter(r => r.exactLoose).length / cer.length : 0,
    };
  };
  return {
    ...pick(rows),
    werEn: en.length ? share(sum2(en, 'editsWords'), sum2(en, 'refWords')) : null,
    conditions: Object.fromEntries(Object.entries(byCondition).map(([k, list]) => [k, pick(list)])),
  };
}

/** 0.0573 → "5.73%" */
export function pct(v, digits = 2) {
  if (v == null || !Number.isFinite(v)) return '—';
  return (v * 100).toFixed(digits) + '%';
}
