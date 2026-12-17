// メインの窓の置き場と、ポインターが部品の上にあるかの計算。electron に触れない（tests/unit/main/main-geom.test.ts）。持ち主：単位 A。
export type Rect = { x: number; y: number; width: number; height: number };
export type Point = { x: number; y: number };

/**
 * 作業領域（タスクバーを除いた所）の右下の角に付ける四角。作業領域より大きければ縮める。
 * 中身は窓の右下に付くので、縮めて切れるのは上と左の余白（影・知らせの置き場）から。
 */
export function cornerBounds(wa: Rect, size: { w: number; h: number }): Rect {
  const width = Math.min(size.w, Math.max(0, wa.width));
  const height = Math.min(size.h, Math.max(0, wa.height));
  return { x: wa.x + wa.width - width, y: wa.y + wa.height - height, width, height };
}

/** 2 つの四角の、位置と大きさのずれの最大（DIP） */
export function drift(a: Rect, b: Rect): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.width - b.width), Math.abs(a.height - b.height));
}

/** 点が四角（pad だけ外へ広げる）の中か */
export function within(p: Point, r: Rect, pad = 0): boolean {
  return p.x >= r.x - pad && p.x < r.x + r.width + pad && p.y >= r.y - pad && p.y < r.y + r.height + pad;
}
