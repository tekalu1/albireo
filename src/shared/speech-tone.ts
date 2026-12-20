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
// 1 文字でも外れたら（[リンク](URL)・arr[0]・[x]）止めていた文字をそのまま本文として流す。終わりには印と判断できる断片だけ捨てる。
//
// 指差しの印（[[point:N]]）: 説明の文の頭に置き、「ここから話す文は N 番目の印の所」と知らせる（声の再生に合わせて画面の印を指す。main の pointer-sync.ts）。
// 形は [[point:N]]・[point:N]（N は 1〜99）、[[point:off]]・[[point:0]]（指すのをやめる）、面を決める [[point:screen:N]]・[[point:c1:N]]（c1 はプレビューの窓の id）。
// 剥がし方（括弧の書き損じ・直後の空白・コードの塊）は調子の印と同じ。調子の印と続けて書いてもよい（[[point:3]][[tone:highlight]]結論です）。

export type SpeechTone = 'normal' | 'highlight' | 'alert' | 'ask';

const TONES: readonly SpeechTone[] = ['highlight', 'alert', 'ask', 'normal'];
/** 印の形（小文字で比べる） */
const TAGS: ReadonlyArray<{ text: string; tone: SpeechTone }> = TONES.flatMap((tone) => [
  { text: `[[tone:${tone}]]`, tone },
  { text: `[tone:${tone}]`, tone },
]);

/**
 * 指差しの印（[[point:N]]）。index は 1 始まりの印の番号（null は指すのをやめる）。
 * target は指す面（'screen'＝デスクトップの画面・'c1' などのプレビューの窓。省くと直近に印を置いた面）
 */
export type SpeechPoint = { index: number | null; target?: string };

/** 本文の一区切り。tone があれば、この文字の直前に印があった（ここから新しい文の調子）。point は、この文字の直前に指差しの印があった */
export type TonePiece = { text: string; tone?: SpeechTone; point?: SpeechPoint };

/** 指差しの印の番号の上限（2 桁まで） */
const POINT_DIGITS = 2;
const POINT_HEAD = 'point:';
/** 指差しの印の中身（面:番号 か 番号）。番号は 1〜99・0・off */
const POINT_BODY = new RegExp(`^(?:(screen|c\\d+):)?(\\d{1,${POINT_DIGITS}}|off)$`);
/** 印の中身の途中（まだ足りないだけで、続けば印になりうる） */
function pointBodyPrefix(body: string): boolean {
  if (!body) return true;
  if ('screen'.startsWith(body) || /^c\d*$/.test(body)) return true;
  const m = /^(?:screen|c\d+):(.*)$/.exec(body);
  const rest = m ? m[1]! : body;
  if (!rest) return !!m;
  return new RegExp(`^\\d{1,${POINT_DIGITS}}$`).test(rest) || 'off'.startsWith(rest);
}
/** 指差しの印の中身を読む（形が違えば undefined） */
function readPoint(body: string): SpeechPoint | undefined {
  const m = POINT_BODY.exec(body);
  if (!m) return undefined;
  const n = m[2] === 'off' ? 0 : Number(m[2]);
  return { index: n >= 1 ? n : null, ...(m[1] ? { target: m[1] } : {}) };
}
/**
 * 指差しの印として s（小文字）を見る。full は印が閉じた（double は [[ で始まる）、prefix は印の途中。どちらでもなければ null
 */
function matchPoint(s: string): { full?: { point: SpeechPoint; double: boolean }; prefix?: boolean } | null {
  const double = s.startsWith('[[');
  const inner = s.slice(double ? 2 : 1);
  if (POINT_HEAD.startsWith(inner)) return { prefix: true };
  if (!inner.startsWith(POINT_HEAD)) return null;
  const rest = inner.slice(POINT_HEAD.length);
  const close = double ? ']]' : ']';
  if (rest.endsWith(close)) {
    const point = readPoint(rest.slice(0, -close.length));
    if (point) return { full: { point, double } };
  }
  // 閉じの途中（[[point:1] の後に ] が来るかもしれない）
  if (double && rest.endsWith(']') && readPoint(rest.slice(0, -1))) return { prefix: true };
  return pointBodyPrefix(rest) ? { prefix: true } : null;
}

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

// 二重括弧だけは未知の印も保留する。名前だけの [[link]] や単なる [[ は本文に残す。
const MARK_START = /^\[\[\/?[a-z][\w-]*$|^\[\[\/$/i;
const MARK = /^\[\[(?:\/[a-z][\w-]*|\/?[a-z][\w-]*:[\w:.-]*)\]?$/i;

export function createToneStreamParser() {
  let held = '';                 // 印の頭と一致している間、手元に止めている文字
  let pending: SpeechTone | undefined; // 剥がした印の調子（次に出す本文の頭に付ける）
  let pendingPoint: SpeechPoint | undefined; // 剥がした指差しの印（次に出す本文の頭に付ける）
  let stars = 0;
  let inlineCode = false;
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
    if (pending !== undefined || pendingPoint !== undefined) {
      out.push({ text: s, ...(pending !== undefined ? { tone: pending } : {}), ...(pendingPoint ? { point: pendingPoint } : {}) });
      pendingPoint = undefined;
      if (pending !== undefined) {
        current = pending;
        closed = false;
        asciiEnd = false;
        if (pending !== 'normal') seen.add(pending);
        pending = undefined;
      }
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
    // 強調の ** は差分や読み上げの文の境目をまたぐ。単独の * は掛け算などに残す。
    if (!held && !fence) {
      if (ch === '*' && !inlineCode) { stars++; return; }
      if (stars === 1) emitText('*');
      stars = 0;
      if (ch === '\n') inlineCode = false;
      else if (ch === '`') inlineCode = !inlineCode;
    }
    if (!held) {
      // コードの塊の中・行の頭が ``` かもしれない間は、印として読まない
      if (ch !== '[' || fence || maybeFence()) { emitText(ch); return; }
      held = '[';
      return;
    }
    const next = held + ch;
    const lower = next.toLowerCase();
    const pt = matchPoint(lower);
    if (pt?.full) {
      held = '';
      pendingPoint = pt.full.point;
      eatSpace = true;
      eatClose = !pt.full.double;
      return;
    }
    if (pt?.prefix) { held = next; return; }
    // 閉じが 1 つ足りない書き損じ（[[point:1] 本文）も指差しの印として読む
    const heldLower = held.toLowerCase();
    if (heldLower.startsWith('[[') && heldLower.endsWith(']')) {
      const short = matchPoint(heldLower + ']');
      if (short?.full) {
        held = '';
        pendingPoint = short.full.point;
        eatSpace = true;
        feed(ch);
        return;
      }
    }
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
    // 正しい印を優先し、閉じの印や未定義の印は調子・指差しを変えずに捨てる。
    if (MARK_START.test(next) || MARK.test(next)) {
      held = next;
      return;
    }
    if (MARK.test(held)) {
      held = '';
      if (ch === ']') eatSpace = true;
      else feed(ch);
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
      if (stars === 1) emitText('*');
      stars = 0;
      inlineCode = false;
      const rest = MARK.test(held) ? '' : held;
      held = '';
      eatSpace = false;
      eatClose = false;
      // 返事の末尾に置かれた印（直しますか？[[tone:ask]]）は、続く本文が無くても返事の調子として残す
      if (pending !== undefined && !rest) {
        current = pending;
        if (pending !== 'normal') seen.add(pending);
      }
      pending = undefined;
      // 本文の続かない指差しの印（返事の末尾の [[point:off]] など）は、空の本文に載せて知らせる
      if (pendingPoint !== undefined && !rest) {
        out.push({ text: '', point: pendingPoint });
        pendingPoint = undefined;
      }
      emitText(rest);
      pendingPoint = undefined;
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
    if (last && p.tone === undefined && p.point === undefined) last.text += p.text; else merged.push({ ...p });
  }
  return { text: merged.map((p) => p.text).join(''), pieces: merged, tone: parser.tone() };
}

/** 印の調子として読める名前か（IPC で届いた値を確かめる） */
export function isSpeechTone(value: unknown): value is SpeechTone {
  return typeof value === 'string' && (TONES as readonly string[]).includes(value);
}
