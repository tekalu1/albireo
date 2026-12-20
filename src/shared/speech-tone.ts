// 話している文・返事の調子（星と吹き出しの非言語表現。Step 1）。純粋な関数だけ（画面・時刻を持たない）。
//   alert      注意・警告（取り返しのつかない操作・失敗・エラー）。星は赤へ寄って困り眉、吹き出しは赤の枠
//   highlight  重要な結論・いちばん伝えたい要点。星は白金に光って弾み、吹き出しは金の枠
//   ask        返事の終わりで人に質問・確認・選択を投げて返事を待つ。星は首をかしげて青く呼吸し、吹き出しは青の枠で残す
//   normal     それ以外（印の無い文）
//
// 調子は文字列の一致では決めない。返事を作る AI 自身が文の頭に見えない印 [[tone:alert]] などを書き（agents/index.ts の instructions）、
// ここでその印を 1 文字も漏らさず剥がして、調子の知らせに替える。印の形は [[tone:X]] と [tone:X]（大文字小文字は問わない）。
// 印の直後の半角空白 1 つも一緒に捨てる。括弧の数の書き損じ（[[tone:X]・[tone:X]]）も印として読み、[ ] を漏らさない。``` / ~~~ のコードの塊の中は印として読まない（そのままの文字として流す）。
//
// 流れの途中で割れて届いても（"[[to" "ne:ale" "rt]]危ないです"）、[ から始まって印の頭と一致している間だけ手元に止め、
// 1 文字でも外れたら（[リンク](URL)・arr[0]・[x]）止めていた文字をそのまま本文として流す。終わり（flush）に残った断片も本文として出す。

export type SpeechTone = 'normal' | 'highlight' | 'alert' | 'ask';

const TONES: readonly SpeechTone[] = ['highlight', 'alert', 'ask', 'normal'];
/** 印の形（小文字で比べる） */
const TAGS: ReadonlyArray<{ text: string; tone: SpeechTone }> = TONES.flatMap((tone) => [
  { text: `[[tone:${tone}]]`, tone },
  { text: `[tone:${tone}]`, tone },
]);

/** 本文の一区切り。tone があれば、この文字の直前に印があった（ここから新しい文の調子） */
export type TonePiece = { text: string; tone?: SpeechTone };

/** 文の終わりの記号（この後に字が来たら、印の無い新しい文＝ normal）。ASCII の . ! ? は後ろに空白が来たときだけ（3.14・v1.2 で切らない） */
const SENTENCE_END = /[。．！？]/u;
const ASCII_END = /[.!?]/;
const LETTER = /[\p{L}\p{N}]/u;

/**
 * 返事の全体の調子。最後の文が ask なら ask、そうでなければ返事の中に出た alert ＞ highlight ＞ normal
 */
export function overallTone(seen: ReadonlySet<SpeechTone>, last: SpeechTone): SpeechTone {
  if (last === 'ask') return 'ask';
  if (seen.has('alert')) return 'alert';
  if (seen.has('highlight')) return 'highlight';
  return 'normal';
}

export function createToneStreamParser() {
  let held = '';                 // 印の頭と一致している間、手元に止めている文字
  let pending: SpeechTone | undefined; // 剥がした印の調子（次に出す本文の頭に付ける）
  let eatSpace = false;          // 印の直後の半角空白 1 つを捨てる
  let eatClose = false;          // 一重の印の直後の余った ] 1 つを捨てる（[tone:alert]] の書き損じ）
  let lineHead = '';             // いまの行の頭（コードの塊の始まり・終わりを見る）
  let fence = false;             // ``` / ~~~ の中
  let fenceChecked = false;      // この行の頭はもう見た
  let current: SpeechTone = 'normal'; // いまの文の調子
  let closed = false;            // いまの文の終わりの記号を出した
  let asciiEnd = false;          // 直前が ASCII の . ! ?（次が空白なら文の終わり）
  const seen = new Set<SpeechTone>();

  let out: TonePiece[] = [];
  function emitText(s: string) {
    if (!s) return;
    if (pending !== undefined) {
      out.push({ text: s, tone: pending });
      current = pending;
      closed = false;
      asciiEnd = false;
      if (pending !== 'normal') seen.add(pending);
      pending = undefined;
    } else {
      const lastPiece = out[out.length - 1];
      if (lastPiece) lastPiece.text += s; else out.push({ text: s });
    }
    for (const ch of s) track(ch);
  }
  /** 文の区切りと、コードの塊の出入りを数える（本文として出した文字だけ） */
  function track(ch: string) {
    if (ch === '\n') {
      lineHead = ''; fenceChecked = false; asciiEnd = false;
      if (!fence) closed = true;
      return;
    }
    if (!fenceChecked) {
      lineHead += ch;
      const s = lineHead.trimStart();
      if (s.length >= 3) {
        fenceChecked = true;
        if (s.startsWith('```') || s.startsWith('~~~')) { fence = !fence; return; }
      } else if (s && !'`~'.startsWith(s[0])) {
        fenceChecked = true;
      }
    }
    if (fence) return;
    const wasAscii = asciiEnd;
    asciiEnd = false;
    if (wasAscii && /\s/.test(ch)) { closed = true; return; }
    if (SENTENCE_END.test(ch)) { closed = true; return; }
    if (ASCII_END.test(ch)) { asciiEnd = true; return; }
    if (closed && LETTER.test(ch)) { current = 'normal'; closed = false; }
  }
  /** 1 文字ずつ入れる。印の頭と一致する間は止め、外れたら止めた分を本文として流す */
  function feed(ch: string) {
    if (eatClose) {
      eatClose = false;
      if (ch === ']') return;
    }
    if (eatSpace) {
      eatSpace = false;
      if (ch === ' ') return;
    }
    if (!held) {
      // コードの塊の中・行の頭が ``` かもしれない間は、印として読まない
      if (ch !== '[' || fence || maybeFence()) { emitText(ch); return; }
      held = '[';
      return;
    }
    const next = held + ch;
    const lower = next.toLowerCase();
    const full = TAGS.find((t) => t.text === lower);
    if (full) {
      held = '';
      pending = full.tone;
      eatSpace = true;
      eatClose = !full.text.startsWith('[[');
      return;
    }
    if (TAGS.some((t) => t.text.startsWith(lower))) { held = next; return; }
    // 閉じが 1 つ足りない書き損じ（[[tone:alert] 本文）も印として読む（[ を本文に漏らさない）
    const short = TAGS.find((t) => t.text.startsWith('[[') && t.text.slice(0, -1) === held.toLowerCase());
    if (short) {
      held = '';
      pending = short.tone;
      eatSpace = true;
      feed(ch);
      return;
    }
    // 外れた：最初の [ を本文に出し、残りは入れ直す（[[[tone:…]] のように、後ろから印が始まることもある）
    const rest = next.slice(1);
    held = '';
    emitText('[');
    for (const c of rest) feed(c);
  }
  /** 行の頭が ` や ~ だけで、まだ ``` かどうか決まっていない */
  function maybeFence() {
    if (fenceChecked) return false;
    const s = lineHead.trimStart();
    return s.length > 0 && /^[`~]+$/.test(s);
  }

  return {
    /** 差分を入れて、出せる本文（印を剥がしたもの）を返す */
    push(chunk: string): TonePiece[] {
      out = [];
      for (const ch of String(chunk ?? '')) feed(ch);
      const result = out;
      out = [];
      return result;
    },
    /** 止めていた断片を本文として出す（流れの終わり・道具の前）。本文の続かない印は文字として出さず、調子だけ残す */
    flush(): TonePiece[] {
      out = [];
      const rest = held;
      held = '';
      eatSpace = false;
      eatClose = false;
      // 返事の末尾に置かれた印（直しますか？[[tone:ask]]）は、続く本文が無くても返事の調子として残す
      if (pending !== undefined && !rest) {
        current = pending;
        if (pending !== 'normal') seen.add(pending);
      }
      pending = undefined;
      emitText(rest);
      const result = out;
      out = [];
      return result;
    },
    /** ここまでの返事の全体の調子 */
    tone(): SpeechTone { return overallTone(seen, current); },
  };
}

/** 返事の全文から印を剥がす（一括。テスト・保存済みの文の掃除用） */
export function parseToneText(text: string): { text: string; pieces: TonePiece[]; tone: SpeechTone } {
  const parser = createToneStreamParser();
  const pieces = [...parser.push(text), ...parser.flush()];
  const merged: TonePiece[] = [];
  for (const p of pieces) {
    const last = merged[merged.length - 1];
    if (last && p.tone === undefined) last.text += p.text; else merged.push({ ...p });
  }
  return { text: merged.map((p) => p.text).join(''), pieces: merged, tone: parser.tone() };
}

/** 印の調子として読める名前か（IPC で届いた値を確かめる） */
export function isSpeechTone(value: unknown): value is SpeechTone {
  return typeof value === 'string' && (TONES as readonly string[]).includes(value);
}
