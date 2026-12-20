// 直前の画面を小さな区画に分け、文字や線のありそうな区画だけを印の窓へ渡す。
export interface ScreenDetail {
  cols: number;
  rows: number;
  cells: Uint8Array;
}

const CELL = 4;
// JPEG の圧縮ノイズや薄い罫線は余白として扱う。
const CONTRAST = 80;

/** nativeImage.toBitmap() の 4 バイト画素。各区画の明暗差を 0/1 で残す。 */
export function screenDetail(bitmap: Uint8Array, width: number, height: number): ScreenDetail {
  const cols = Math.ceil(width / CELL), rows = Math.ceil(height / CELL);
  const cells = new Uint8Array(cols * rows);
  for (let row = 0; row < rows; row++) {
    const top = Math.floor(row * height / rows);
    const bottom = Math.floor((row + 1) * height / rows);
    for (let col = 0; col < cols; col++) {
      const left = Math.floor(col * width / cols);
      const right = Math.floor((col + 1) * width / cols);
      let low = 255, high = 0;
      for (let y = Math.max(0, top - 1); y < bottom; y++) {
        for (let x = Math.max(0, left - 1); x < right; x++) {
          const i = (y * width + x) * 4;
          const light = (bitmap[i]! + 2 * bitmap[i + 1]! + bitmap[i + 2]!) / 4;
          low = Math.min(low, light);
          high = Math.max(high, light);
        }
      }
      if (high - low >= CONTRAST) cells[row * cols + col] = 1;
    }
  }
  return { cols, rows, cells };
}

/** 窓と撮影の倍率は異なるので、画面全体に対する割合で同じ場所を見る。 */
export function hasDetail(detail: ScreenDetail | undefined, size: { w: number; h: number }, box: { x: number; y: number; w: number; h: number }): boolean {
  if (!detail) return false;
  const { cols, rows, cells } = detail;
  const left = Math.max(0, Math.floor(box.x * cols / size.w));
  const top = Math.max(0, Math.floor(box.y * rows / size.h));
  const right = Math.min(cols, Math.ceil((box.x + box.w) * cols / size.w));
  const bottom = Math.min(rows, Math.ceil((box.y + box.h) * rows / size.h));
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) if (cells[y * cols + x]) return true;
  }
  return false;
}
