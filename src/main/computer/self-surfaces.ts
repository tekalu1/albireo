// Albireo 自身の「見えている UI」の四角（画面の座標・DIP）。AI の座標操作を断る判定（self-guard.ts）の入力。
//   - メインの窓: 星・開いたパネル・画面が知らせた部品（吹き出し・知らせ・端のタブなど）。窓の透明な所は含めない
//   - ほかの Albireo の窓（設定・ノート・プレビューなど）: 見えている窓の四角
//   - 除くのはクリックを通す窓。それらは focusable: false で作る決まり（光の枠の overlay.ts・Pleiad の操作中の札 computer-overlay.cjs）
import { BrowserWindow } from 'electron';
import { getMainSurfaces, getMainWindow } from '../windows/main-window';
import type { Rect } from './self-guard';

export function selfSurfaces(): Rect[] {
  const main = getMainWindow();
  const rects: Rect[] = getMainSurfaces();
  for (const w of BrowserWindow.getAllWindows()) {
    if (w === main || w.isDestroyed() || !w.isVisible() || w.isMinimized() || !w.isFocusable()) continue;
    rects.push(w.getBounds());
  }
  return rects;
}
