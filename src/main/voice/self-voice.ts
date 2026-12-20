// 「自分の声だけに反応する」ための計算（依存なし。試験から直接呼ぶ）。
// - 人の声かどうか（Silero VAD）の結果を、音の流れの位置（ms）で覚える表
// - 覚えた声（192 個の数の単位ベクトル 1 本）との似かたの計算・更新・保存の形
// - 発話を聞くか聞き流すかの決まり（judgeSpeaker）と、読み上げを止める言葉（isStopWord）
// 音そのものはどこにも残さない。保存するのは数の並び 1 本と、軽い情報（回数・日時）だけ。

/** これ以上似ていれば、その場で本人の声として通す（cos の値） */
export const ACCEPT_SIMILARITY = 0.45;
/** 覚えた声を少しずつ合わせ直すのは、これ以上似ている発話だけ（他人の声を混ぜない） */
export const UPDATE_SIMILARITY = 0.55;
/** これより短い発話は、似かただけでは判定しない（短い音の特徴はぶれやすい） */
export const SHORT_UTTERANCE_MS = 1000;
/** 覚えた声を合わせ直すのは、これ以上の長さの声のある発話だけ */
export const UPDATE_MIN_VOICED_MS = 1500;
/** 合わせ直しの重み（移動平均）。1 回で大きく動かさない */
export const UPDATE_WEIGHT = 0.08;
/** 会話の続きとみなす間（最後のやりとりから） */
export const CONTEXT_MS = 30_000;
/** 1 文の手本に要る、声のある長さ */
export const ENROLL_MIN_VOICED_MS = 1500;

// ---- 人の声の表（VAD） ------------------------------------------------------------------------

/** 音の流れの位置ごとに「声が続いていたか」を覚える。古い分は捨てる */
export function createSpeechTimeline(keepMs = 60_000) {
  let spans: { start: number; end: number; on: boolean }[] = [];
  let done = 0, from = -1;
  return {
    /** VAD がここまで見終えた位置（ms） */
    get processedMs() { return done; },
    record(start: number, end: number, on: boolean) {
      if (from < 0) from = start;
      spans.push({ start, end, on });
      done = Math.max(done, end);
      if (spans.length && spans[0].end < done - keepMs) spans = spans.filter(s => s.end >= done - keepMs);
    },
    /** [start, end] に声があったか。まだ見終えていない・見始める前の音を含むときは null（分からないときは通す側に倒す） */
    speechIn(start: number, end: number): boolean | null {
      if (spans.some(s => s.on && s.end > start && s.start < end)) return true;
      if (done < end || from < 0 || start < from) return null;
      return false;
    },
    reset() { spans = []; done = 0; from = -1; },
  };
}

// ---- 覚えた声の計算 ---------------------------------------------------------------------------

export function unitVector(values: ArrayLike<number>): Float32Array {
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i] * values[i];
  const norm = Math.sqrt(sum) || 1;
  return Float32Array.from(values, v => v / norm);
}

/** 2 本の単位ベクトルの似かた（cos）。長さが違えば 0 */
export function similarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length || !a.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

/** 手本の文ごとの特徴を平均して、1 本の単位ベクトルにする */
export function averageVoice(list: ArrayLike<number>[]): Float32Array | null {
  if (!list.length) return null;
  const sum = new Float32Array(list[0].length);
  for (const v of list) {
    const u = unitVector(v);
    for (let i = 0; i < sum.length; i++) sum[i] += u[i];
  }
  return unitVector(sum);
}

/** 覚えた声を、新しい発話の方へ少しだけ寄せる（移動平均のあと長さ 1 に戻す） */
export function blendVoice(current: ArrayLike<number>, next: ArrayLike<number>, weight = UPDATE_WEIGHT): Float32Array {
  const n = unitVector(next);
  return unitVector(Array.from(current, (v, i) => (1 - weight) * v + weight * n[i]));
}

// ---- 保存の形 -------------------------------------------------------------------------------

export interface VoiceProfile {
  /** 形の版 */
  v: 1;
  /** 特徴を取ったモデル（違うモデルの値とは比べない） */
  model: string;
  /** 単位ベクトル */
  e: Float32Array;
  /** 覚え直しも含め、手本と合わせ直しに使った回数 */
  n: number;
  /** 覚えた日時 */
  at: number;
  /** 最後に合わせ直した日時 */
  up: number;
}

const SCALE = 32767;

/** 保存用の文字列にする。値は -1〜1 なので 16 bit の整数に丸めて base64 にする（192 個で約 0.5 KB） */
export function encodeProfile(profile: VoiceProfile): string {
  const ints = new Int16Array(profile.e.length);
  for (let i = 0; i < ints.length; i++) ints[i] = Math.round(Math.max(-1, Math.min(1, profile.e[i])) * SCALE);
  return JSON.stringify({
    v: 1, model: profile.model, dim: ints.length, n: profile.n, at: profile.at, up: profile.up,
    e: Buffer.from(ints.buffer, ints.byteOffset, ints.byteLength).toString('base64'),
  });
}

/** 保存した文字列から戻す。形が合わなければ null（覚えていない扱い） */
export function decodeProfile(text: string, model: string, dim: number): VoiceProfile | null {
  try {
    const raw = JSON.parse(text) as { v?: number; model?: string; dim?: number; n?: number; at?: number; up?: number; e?: string };
    if (raw.v !== 1 || raw.model !== model || raw.dim !== dim || typeof raw.e !== 'string') return null;
    const bytes = Buffer.from(raw.e, 'base64');
    if (bytes.length !== dim * 2) return null;
    const ints = new Int16Array(dim);
    for (let i = 0; i < dim; i++) ints[i] = bytes.readInt16LE(i * 2);
    return {
      v: 1, model, e: unitVector(Array.from(ints, x => x / SCALE)),
      n: Number(raw.n) || 1, at: Number(raw.at) || 0, up: Number(raw.up) || 0,
    };
  } catch { return null; }
}

// ---- 聞くか聞き流すか ---------------------------------------------------------------------------

// 読み上げを止める言葉だけの発話（後ろに「ください」「お願い」などが付いてもよい）。
// 照合の前に空白・句読点・長音・小さい「っ」を消すので、「待って」は「待て」、「ちょっと」は「ちょと」として照合する
const STOP = /^(?:ちょと)?(?:止めて|とめて|止まて|とまて|ストップ|すとぷ|待て|まて|静かに|しずかに|黙て|だまて|もういい(?:よ|です)?|やめて|stop|wait|holdon|bequiet|enough|shh+|shush)(?:ください|下さい|くれ|お願い(?:します)?|おねがい(?:します)?|please)?$/i;

export function isStopWord(text: string): boolean {
  const value = String(text ?? '').replace(/[\s。、．，,.!！?？…~～・\-ーっ]+/g, '');
  return !!value && STOP.test(value);
}

export interface SpeakerCheck {
  /** 声を覚えているか */
  registered: boolean;
  /** 覚えた声との似かた。照合できなかったときは null */
  similarity: number | null;
  /** 発話の中の声のある長さ */
  voicedMs: number;
  /** 会話の続き（作業中・読み上げ中・少し前にやりとりした） */
  context: boolean;
  /** 読み上げ中に「止めて」などと言った */
  stopWhileSpeaking: boolean;
}

/**
 * 聞く（accept）か、聞き流す（reject）か。
 * - 声を覚えていない・照合できなかったときは、これまでどおり誰の声でも聞く
 * - 似かたが ACCEPT_SIMILARITY 以上なら聞く
 * - 1 秒未満の短い発話は、会話の続きか、読み上げ中の停止の言葉なら聞く（短い音の似かたはぶれるので、それだけでは決めない）
 */
export function judgeSpeaker(check: SpeakerCheck): 'accept' | 'reject' {
  if (!check.registered || check.similarity === null) return 'accept';
  if (check.similarity >= ACCEPT_SIMILARITY) return 'accept';
  if (check.stopWhileSpeaking) return 'accept';
  if (check.voicedMs < SHORT_UTTERANCE_MS && check.context) return 'accept';
  return 'reject';
}

/** 聞いた発話で覚えた声を合わせ直してよいか（AI が動いて最後まで終わった回だけ、呼ぶ側が確かめてから使う） */
export function shouldUpdate(similarityValue: number | null, voicedMs: number): boolean {
  return similarityValue !== null && similarityValue >= UPDATE_SIMILARITY && voicedMs >= UPDATE_MIN_VOICED_MS;
}
