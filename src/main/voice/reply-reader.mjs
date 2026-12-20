// Pleiad core/voice/reply-reader.mjs（Apache-2.0）から Albireo 用に移植。
// エージェントの返事（text.delta の差分）から、読み上げる文を切り出す（通話モード。docs/specs/web.md）。
//
// 読むのは返事の本文だけ。コードのブロック・表・長い作業ログは読まず、ブロックの終わりに「コードは画面に出しました」と短く言う（種類ごとに 1 ターンに 1 回）。
// 1 文目が閉じた時点ですぐ出す（返事の全体を待たない）。文の切れ目は 。！？ と、ASCII の .!? のあとに空白か改行が来たとき、改行（段落・箇条書きの 1 項目）。
// 各ブロックの 1 文目だけは、読点（、，,）が来て 8 字を超えていればそこで切る（最初の音を早くする。小さく割りすぎると抑揚が途切れ、短い断片は遅く読まれるので 8 字を下限にする）。
// 切れ目が来ないまま 80 字に届いたら、直近の読点か空白で切る（無ければその場で）。
// 1 文目だけは 40 字を超えたら、読点か空白の切れ目があればそこで切る（最初の音を早くする。日本語の語の途中では切らない。切れ目が無ければ従来どおり 80 字まで待つ）。
// 1 ターンに読む量には上限（既定 1500 字）がある。超えた分は読まない。
//
// 行頭で種類を決める（行の始まりが分かれば、その行の途中でも文を出せる）: ``` / ~~~ のフェンス（閉じるまで）・先頭の |（表）・4 字以上の字下げ（コード）・
// 日時・$ ・at ・diff の行頭（ログ）。それ以外は本文。見出しの #・箇条書きの印・引用の > は外す。
// 本文の中の記法は読む前に外す: **強調**・`コード`（30 字を超えるものは読まない）・[文字](URL)→文字・URL・HTML のタグ・絵文字。
//
// 文の調子（@shared/speech-tone）: push(delta, tone) の tone は「delta の頭の直前に印があった」こと（agents/index.ts が印を剥がして渡す）。
// 生の印 [[tone:X]] が混じった差分を入れても、ここでも剥がして同じに扱う（二重の守り。読む文に印は残らない）。
// 印はそこから始まる文の調子。読点・長さで割った後ろの区切りも同じ文なので引き継ぎ、文の終わり（。！？・. の後の空白・改行）で normal に戻す。
// 印の手前に読みかけの文があれば、そこで区切る（印は文の頭に付くもの）。say の info.tone で渡す（無ければ normal）。
//
// 指差しの印（[[point:N]]）も同じく文の頭に付く。push(delta, tone, point) の point、または生の印を剥がしたもの。
// 流れの中では私用領域の字（0xE100 + 番号の札）で位置を持ち、その字から始まる文の 1 つ目の区切りの say の info.point で渡す。
// 読点・長さで割った後ろの区切りには付けない（指差しは前の区切りのまま。動かすのは印のある所だけ）。

import { createToneStreamParser } from '../../shared/speech-tone';

const FENCE = /^(```|~~~)/;
const LOG_LINE = /^(?:\d{4}-\d{2}-\d{2}[ T]\d|\[\d{1,2}:\d{2}|\$ |at\s+\S+\s*\(|diff --git|@@ |\+\+\+ |--- [ab]\/|index [0-9a-f]{7}|[A-Z]:\\|\/[\w.-]+\/[\w.-]+\/[\w.-]+)/;
const PROSE_PREFIX = /^(?:\s*(?:[-*+]|\d+[.)])\s+|\s*#{1,6}\s+|\s*>\s?)+/;
const LIST_MARK = /^(?:[-*+]|\d+[.)])\s/;
const CLOSERS = /^[」』）)”’"'\]】〕》〉]+/u;

export const FIRST_MIN_CHARS = 8;
export const FIRST_MAX_CHARS = 40;
export const SENTENCE_MAX_CHARS = 80;
export const TURN_MAX_CHARS = 1500;

// 印の位置を文字の流れの中で持つための、表に出ない字（私用領域）。行の種類の判定と読む文からは外す
const MARKS = { normal: '\uE000', highlight: '\uE001', alert: '\uE002', ask: '\uE003' };
const MARK_TONE = new Map(Object.entries(MARKS).map(([tone, ch]) => [ch, tone]));
// 指差しの印の札。0xE100 からの字に、このターンの何番目の印かを持たせる（字の範囲の中で回す）
const POINT_BASE = 0xE100;
const POINT_SLOTS = 0x700;
const MARK_RE = /[\uE000-\uE8FF]/g;
const isMark = (ch) => MARK_TONE.has(ch) || (ch.charCodeAt(0) >= POINT_BASE && ch.charCodeAt(0) < POINT_BASE + POINT_SLOTS);
const bare = (s) => s.replace(MARK_RE, '');

/** 読み上げる 1 文にする（記法を外す）。読むものが無ければ '' */
export function cleanSentence(raw) {
  let s = String(raw ?? '');
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '');                   // 画像
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');                // [文字](URL) → 文字
  s = s.replace(/<[^>\n]{1,200}>/g, '');                        // HTML のタグ
  s = s.replace(/https?:\/\/\S+/g, '');                         // URL
  s = s.replace(/`([^`]*)`/g, (_, inner) => (inner.length > 30 ? '' : inner));
  s = s.replace(/(\*\*|__)(.+?)\1/g, '$2').replace(/\*([^*\n]+)\*/g, '$1');
  s = s.replace(MARK_RE, '');
  s = s.replace(/\p{Extended_Pictographic}️?/gu, '');
  s = s.replace(/\s+/g, ' ').trim().replace(CLOSERS, '').trim();
  return /[\p{L}\p{N}]/u.test(s) ? s : '';
}

/**
 * @param {object} o
 * @param {(sentence: string, info: { first: boolean, skip?: string, tone: 'normal' | 'highlight' | 'alert' | 'ask', point?: { index: number | null, target?: string } }) => void} o.say  読む文（skip は「コードは画面に出しました」のような言い添えの種類。tone はその文の調子。point はこの文から指す印）
 * @param {{ code: string, table: string, log: string }} o.phrases 言い添えの文（辞書から引いたもの）
 * @param {number} [o.turnMaxChars]
 */
export function createReplyReader({ say, phrases, turnMaxChars = TURN_MAX_CHARS, firstMinChars = FIRST_MIN_CHARS, firstMaxChars = FIRST_MAX_CHARS, maxChars = SENTENCE_MAX_CHARS }) {
  let line = '';             // いまの行（改行まで）
  let kind = null;           // null（未決）| 'prose' | 'skip'
  let skipKind = 'code';
  let inFence = false;
  let fenceOpening = false;
  let sent = '';             // 読み上げる文の元（本文だけ）
  let asciiEnd = false;      // 直前が ASCII の . ! ?（次が空白なら文の終わり）
  let first = true;          // このブロックの 1 文目か
  let skipped = new Set();   // このブロックで読まなかった種類
  let announced = new Set(); // このターンに言い添えた種類
  let spoken = 0;            // このターンに読んだ字数
  let tone = 'normal';       // いま読んでいる文の調子（印で決まり、文の終わりで normal に戻る）
  let tags = createToneStreamParser(); // 生の印が混じったときに剥がす
  let points = [];           // 指差しの印の札（字の番号 → 印）
  let pointCount = 0;        // このターンに出した札の数
  let pendingPoint;          // 次に出す文に付ける指差し（無ければ undefined）

  /** 読みかけの文を出す。split は読点・長さで割った途中の区切り（同じ文が続くので調子を残す） */
  const closeSentence = (split = false) => {
    const text = cleanSentence(sent);
    sent = '';
    asciiEnd = false;
    if (!text) return;
    const toneOf = tone;
    if (!split) tone = 'normal';
    const pointOf = pendingPoint;
    pendingPoint = undefined;
    if (spoken + text.length > turnMaxChars) return;
    spoken += text.length;
    const wasFirst = first;
    first = false;
    say(text, { first: wasFirst, tone: toneOf, ...(pointOf ? { point: pointOf } : {}) });
  };

  const addProse = (ch) => {
    const marked = MARK_TONE.get(ch);
    if (marked) {
      // 印は文の頭。読みかけの文があればそこで区切り、ここからの文の調子にする
      if (cleanSentence(sent)) closeSentence();
      else asciiEnd = false;
      tone = marked;
      return;
    }
    if (isMark(ch)) {
      // 指差しの印も文の頭。読みかけの文があればそこで区切り、ここからの文に指差しを付ける
      if (cleanSentence(sent)) closeSentence();
      else asciiEnd = false;
      pendingPoint = points[ch.charCodeAt(0) - POINT_BASE];
      return;
    }
    if (asciiEnd && /\s/.test(ch)) { closeSentence(); return; }
    asciiEnd = false;
    sent += ch;
    if ('。！？'.includes(ch)) closeSentence();
    else if ('.!?'.includes(ch)) asciiEnd = true;
    else if (first && '、，,'.includes(ch) && sent.length >= firstMinChars) closeSentence(true);
    else if (sent.length >= (first ? firstMaxChars : maxChars)) {
      let at = -1;
      for (const mark of ['、', '，', ',', ' ']) at = Math.max(at, sent.lastIndexOf(mark));
      if (at >= firstMinChars) { const rest = sent.slice(at + 1); sent = sent.slice(0, at + 1); closeSentence(true); sent = rest; }
      // 1 文目は語の途中で切らない（切れ目が無ければ 80 字まで待つ）
      else if (!first || sent.length >= maxChars) closeSentence(true);
    }
  };

  /** 行の本文を読む。行頭の字下げ・箇条書きの印などは外し、文の調子の印はそのまま渡す */
  const feedLine = () => {
    const plain = bare(line);
    const trimmed = plain.trimStart();
    const prefix = trimmed.match(PROSE_PREFIX)?.[0].length ?? 0;
    const skip = plain.length - trimmed.length + prefix;
    let i = 0;
    for (const ch of line) {
      if (isMark(ch)) { addProse(ch); continue; }
      if (i++ >= skip) addProse(ch);
    }
  };

  /** 行頭の種類を決める。まだ決められなければ何もしない */
  const decide = (atNewline) => {
    if (kind !== null) return;
    const s = bare(line).trimStart();
    if (inFence) { kind = 'skip'; skipKind = 'code'; return; }
    if (s.startsWith('|')) { kind = 'skip'; skipKind = 'table'; return; }
    if (s.length >= 3 && FENCE.test(s)) { kind = 'skip'; skipKind = 'code'; fenceOpening = true; return; }
    if (s.length < 3 && s.startsWith('`') && !atNewline) return;     // ``` の途中かもしれない
    const indented = /^( {4,}|\t)/.test(bare(line));
    if (indented && s.length >= 3 && !LIST_MARK.test(s)) { kind = 'skip'; skipKind = 'code'; return; }
    // 日本語の字で始まる行は本文（ログ・コードの行頭は英数字・記号）。すぐ読み始められる
    if (/^[\u3040-\u30ff\u3400-\u9fff]/.test(s.replace(PROSE_PREFIX, ''))) { kind = 'prose'; feedLine(); return; }
    if (s.length < 12 && !atNewline) return;                          // ログの行頭を見分けるには少し要る
    if (/^at\s/.test(s) && !s.includes('(') && s.length < 40 && !atNewline) return;   // スタックのフレーム（at 関数名 (場所)）は括弧まで見ないと本文と見分けられない
    if (LOG_LINE.test(s)) { kind = 'skip'; skipKind = 'log'; return; }
    kind = 'prose';
    feedLine();
  };

  const endLine = () => {
    decide(true);
    if (kind === 'prose') closeSentence();
    else if (kind === 'skip') {
      skipped.add(skipKind);
      if (fenceOpening) { inFence = true; fenceOpening = false; }
      else if (inFence && FENCE.test(bare(line).trimStart())) inFence = false;
    }
    line = '';
    kind = null;
  };

  const pushChars = (text) => {
    for (const ch of text) {
      if (ch === '\r') continue;
      if (ch === '\n') { endLine(); continue; }
      line += ch;
      if (kind === null) decide(false);
      else if (kind === 'prose') addProse(ch);
    }
  };
  /** 指差しの印を札の字にする */
  const pointChar = (point) => {
    const slot = pointCount++ % POINT_SLOTS;
    points[slot] = point;
    return String.fromCharCode(POINT_BASE + slot);
  };
  const pushPieces = (pieces) => {
    for (const piece of pieces) {
      if (piece.tone) pushChars(MARKS[piece.tone] ?? '');
      if (piece.point) pushChars(pointChar(piece.point));
      pushChars(bare(piece.text));
    }
  };

  return {
    /**
     * text.delta の差分を入れる。tone は、この差分の頭の直前に文の調子の印があったこと（agents/index.ts が剥がしたもの）
     * @param {string} delta
     * @param {'normal' | 'highlight' | 'alert' | 'ask'} [tone]
     * @param {{ index: number | null, target?: string }} [point] この差分の頭の直前にあった指差しの印
     */
    push(delta, tone, point) {
      const toneMark = tone && MARKS[tone];
      if (toneMark || point) pushPieces(tags.flush());
      if (toneMark) pushChars(MARKS[tone]);
      if (point) pushChars(pointChar(point));
      pushPieces(tags.push(String(delta ?? '')));
    },
    /** text.end: 残りを読み、読まなかったもの（コード・表・ログ）を言い添える。次の本文は新しいブロック */
    end() {
      pushPieces(tags.flush());
      if (line) endLine();
      closeSentence();
      tone = 'normal';
      for (const k of ['code', 'table', 'log']) {
        if (skipped.has(k) && !announced.has(k)) {
          announced.add(k);
          if (phrases[k]) say(phrases[k], { first: false, skip: k, tone: 'normal' });
        }
      }
      skipped = new Set();
      inFence = false;
      fenceOpening = false;
      first = true;
    },
    /** 新しいターン（ユーザーの発言）。言い添えと字数の数え直し、読みかけは捨てる */
    reset() {
      line = ''; kind = null; sent = ''; asciiEnd = false; inFence = false; fenceOpening = false;
      first = true; skipped = new Set(); announced = new Set(); spoken = 0;
      tone = 'normal'; tags = createToneStreamParser(); points = []; pointCount = 0; pendingPoint = undefined;
    },
  };
}

/** 返事の全文から読む文の一覧（テスト・見積もり用） */
export function sentencesOf(text, phrases = { code: 'code', table: 'table', log: 'log' }) {
  const out = [];
  const reader = createReplyReader({ say: (s, info) => out.push({ text: s, ...info }), phrases });
  reader.push(text);
  reader.end();
  return out;
}
