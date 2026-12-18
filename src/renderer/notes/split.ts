// ノートの窓の広め（2 列）での、文字起こしと要約の幅の割合（純粋な部品）。
// 割合は「文字起こしの列 ÷ 2 つの列の合計」。間の掴み（.n-grip）の幅は数えない。
// 人が替えた割合はこの PC に残す（広め・細めの切り替えと同じく localStorage）。

/** 初めの割合。広めの元の形（文字起こし 1.35 : 要約 1）と同じ */
export const SPLIT_DEFAULT = 1.35 / 2.35;
/** 文字起こしの列の狭さ・広さの限り（どちらの列も読める幅を残す） */
export const SPLIT_MIN = 0.3;
export const SPLIT_MAX = 0.75;
/** 矢印キー 1 回で動かす割合（Shift を押していると STEP_BIG） */
export const SPLIT_STEP = 0.02;
export const SPLIT_STEP_BIG = 0.1;
export const SPLIT_KEY = 'albireo.notes.split';

export const clampSplit = (r: number): number => (Number.isFinite(r) ? Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, r)) : SPLIT_DEFAULT);

/** 残っていた割合を読む（無い・壊れているときは初めの割合） */
export const readSplit = (raw: string | null): number => {
  const r = raw == null || raw === '' ? NaN : Number(raw);
  return Number.isFinite(r) ? clampSplit(r) : SPLIT_DEFAULT;
};

/**
 * ポインターの横の位置から割合を出す。left＝文字起こしの列の左端、right＝要約の列の右端、grip＝間の掴みの幅（すべて同じ座標）。
 * 掴みの真ん中がポインターに来るようにする
 */
export const splitFromPointer = (x: number, left: number, right: number, grip: number): number => {
  const span = right - left - grip;
  if (!(span > 0)) return SPLIT_DEFAULT;
  return clampSplit((x - left - grip / 2) / span);
};

/** キーで動かした後の割合。扱わないキーは null */
export const splitFromKey = (r: number, key: string, big = false): number | null => {
  const step = big ? SPLIT_STEP_BIG : SPLIT_STEP;
  if (key === 'ArrowLeft' || key === 'ArrowDown') return clampSplit(r - step);
  if (key === 'ArrowRight' || key === 'ArrowUp') return clampSplit(r + step);
  if (key === 'Home') return SPLIT_MIN;
  if (key === 'End') return SPLIT_MAX;
  return null;
};

/** grid の列の幅にする（文字起こしの列を fr で。要約の列は 1fr） */
export const splitColumn = (r: number): string => {
  const c = clampSplit(r);
  return `${(c / (1 - c)).toFixed(4)}fr`;
};

/** 画面に読み上げる割合（%） */
export const splitPercent = (r: number): number => Math.round(clampSplit(r) * 100);
