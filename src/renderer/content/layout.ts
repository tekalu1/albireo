// 窓の置き場所（DOM に触らない。tests/unit/content で試す）。持ち主：単位 E。
// モックの机（1280×800）の置き方を、本当の画面に広げる：
// - 右の列（幅 560、端から 24）。上から ピンの窓 → ピン無しの窓 の順に、間 16 で積む
// - 説明は高さ 320、表・文書は 240（2 つ続けば左右に半分ずつ＝モックの bl / br）、書き込みは列の下まで（最大 720）
// - 列の下は星の上（吹き出しの分 48 を空ける）で止める。入りきらなければ左に次の列
// - 最大化は列の左から右まで（作業領域の端から 24）

export interface LayoutWin { id: string; kind: string; pinned: boolean; max: boolean; order: number }
export interface LayoutArea { w: number; h: number; orb: { x: number; y: number; width: number; height: number } }
export interface Slot { x: number; y: number; w: number; h: number; z: number; half?: 'l' | 'r' }

/** 机の px（モックの tokens.content.css と同じ値） */
export const SZ = { margin: 24, gap: 16, w: 560, hA: 288, hB: 272, fullMax: 720, fullMin: 360, bubble: 48 };

const isSmall = (k: string): boolean => k === 'table' || k === 'markdown';

export function layout(wins: LayoutWin[], area: LayoutArea): Map<string, Slot> {
  const out = new Map<string, Slot>();
  const right = area.w - SZ.margin;
  const top = SZ.margin;
  const colX0 = right - SZ.w;
  // 星が列の下にあれば、星の吹き出し（字幕は星の左上へ伸びる）の分を空けて止める
  const orbInCol = area.orb.x + area.orb.width > colX0 && area.orb.x < right;
  const bottom0 = orbInCol ? Math.min(area.h - SZ.margin, area.orb.y - SZ.gap - SZ.bubble) : area.h - SZ.margin;
  const fullH = (bottom: number): number => Math.max(SZ.fullMin, Math.min(SZ.fullMax, bottom - top));
  const half = (SZ.w - SZ.gap) / 2;

  const order = [...wins].sort((a, b) => (a.pinned === b.pinned ? a.order - b.order : a.pinned ? -1 : 1));
  let col = 0, y = top;
  const colX = (): number => colX0 - col * (SZ.w + SZ.gap);
  const colBottom = (): number => (col === 0 ? bottom0 : area.h - SZ.margin);
  const zOf = (w: LayoutWin): number => (w.max ? 200 : w.pinned ? 100 : 0) + w.order + 1;

  for (let i = 0; i < order.length; i++) {
    const w = order[i]!;
    const next = order[i + 1];
    const pair = isSmall(w.kind) && next && isSmall(next.kind) && next.pinned === w.pinned;
    const h = w.kind === 'annotate' ? fullH(colBottom()) : w.kind === 'explain' ? SZ.hA : SZ.hB;
    if (y > top && y + h > colBottom()) { col++; y = top; }
    const hh = w.kind === 'annotate' ? fullH(colBottom()) : h;
    if (pair) {
      out.set(w.id, { x: colX(), y, w: half, h: hh, z: zOf(w), half: 'l' });
      out.set(next!.id, { x: colX() + half + SZ.gap, y, w: half, h: hh, z: zOf(next!), half: 'r' });
      i++;
    } else {
      out.set(w.id, { x: colX(), y, w: SZ.w, h: hh, z: zOf(w) });
    }
    y += hh + SZ.gap;
  }
  // 最大化：作業領域の左から右まで（高さは書き込みの窓と同じ）
  for (const w of wins) {
    if (!w.max) continue;
    out.set(w.id, { x: SZ.margin, y: top, w: area.w - SZ.margin * 2, h: Math.max(SZ.fullMin, bottom0 - top), z: zOf(w) });
  }
  return out;
}
