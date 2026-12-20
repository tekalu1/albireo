import type { OpenDir, Rect } from '../windows/main-geom';

// 板（--sz-set-w）と影の余白（--sp-5）。隙間は見える板の端から測る。
export const SHEET = { w: 432, pad: 24, gap: 12, minH: 320, maxH: 720 };

/** 星・吹き出し・入力欄が収まる透明な窓全体を避ける。字幕や入力欄の開閉では動かさない。 */
export function sheetRect(wa: Rect, panel: Rect, main: Rect, dir: OpenDir, wanted: number = SHEET.maxH): Rect {
  const { pad, gap } = SHEET;
  const width = SHEET.w + 2 * pad;
  const right = wa.x + wa.width, bottom = wa.y + wa.height;
  const leftSpace = Math.min(panel.x, main.x) - wa.x;
  const rightSpace = right - Math.max(panel.x + panel.width, main.x + main.width);
  const above = Math.min(panel.y, main.y) - wa.y;
  const below = bottom - Math.max(panel.y + panel.height, main.y + main.height);
  const h = Math.round(Math.max(SHEET.minH, Math.min(wanted, SHEET.maxH)));

  // 開く側、反対側の順で探す。左右に入らなければ上下の広い方で高さを縮める。
  const need = width - pad + gap;
  const preferred = dir.x === 'left' ? leftSpace : rightSpace;
  const left = preferred >= need ? dir.x === 'left' : leftSpace >= rightSpace;
  const space = left ? leftSpace : rightSpace;
  if (space < need && Math.max(above, below) >= SHEET.minH - pad + gap) {
    const height = Math.min(h, Math.max(above, below) + pad - gap);
    const w = Math.min(width, wa.width);
    const x = dir.x === 'left' ? panel.x + panel.width - w + pad : panel.x - pad;
    return { x: Math.max(wa.x, Math.min(x, right - w)), y: above > below ? wa.y : bottom - height, width: w, height };
  }

  // 上下にも最小の高さが取れない場合は、重なりを避けるため横幅を制限する。
  const w = Math.min(width, Math.max(2 * pad + 1, space + pad - gap));
  const x = left ? wa.x + space + pad - gap - w : right - space - pad + gap;
  const up = dir.y === 'up';
  const edge = up ? Math.min(bottom, panel.y + panel.height + pad) : Math.max(wa.y, panel.y - pad);
  const height = Math.min(h, up ? edge - wa.y : bottom - edge);
  return { x, y: up ? edge - height : edge, width: w, height };
}
