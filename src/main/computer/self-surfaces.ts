// Albireo 自身の「見えている UI」の四角（画面の座標・DIP）。AI の座標操作を断る判定（self-guard.ts）の入力。判定のたびに作る。
//   - メインの窓: 星・開いたパネル・画面に聞いた部品（吹き出し・知らせ・端のタブなど）。窓の透明な所は含めない
//   - ほかの Albireo の窓（設定・ノートなど）: 見えている窓の四角。プレビューの窓は AI が操作できるので含めない
import { BrowserWindow } from 'electron';
import { isPreviewWindow } from '../content/preview-window-registry';
import { getMainSurfaces, getMainWindow } from '../windows/main-window';
import { receivesClicks } from '../windows/mouse';
import type { Surface } from './self-guard';

interface Native {
  windowAt(x: number, y: number): number;
  rootOf(hwnd: number): number;
}

export async function selfSurfaces(native?: Native | null): Promise<Surface[]> {
  const rects: Surface[] = await getMainSurfaces();
  const main = getMainWindow();
  for (const w of BrowserWindow.getAllWindows()) {
    if (w === main || isPreviewWindow(w) || !receivesClicks(w)) continue;
    // 題や URL には利用者の情報が入るので、既知のページ名と窓番号だけを記録する。
    const page = w.webContents.getURL().match(/\/(settings|onboarding|notes|preview-window)\.html(?:[?#]|$)/)?.[1];
    const surface: Surface = { ...w.getBounds(), name: (page ?? 'window') + '#' + w.id };
    // Windows の isVisible は他の窓の後ろでも真。四角が重なった点だけ、実際の入力先を調べる。
    if (native) {
      const hwnd = w.getNativeWindowHandle().readUInt32LE();
      surface.receives = p => {
        const hit = native.windowAt(p.x, p.y);
        return !hit || (native.rootOf(hit) || hit) === hwnd;
      };
    }
    rects.push(surface);
  }
  return rects;
}
