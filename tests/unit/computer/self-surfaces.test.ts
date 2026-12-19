// Albireo 自身の見えている UI の四角（self-surfaces.ts）。メインの窓の部品に、見えているほかの窓（設定・ノート・プレビュー）を足す。
// クリックを通す窓（focusable: false。光の枠・AI のカーソル）と、隠れた・最小化した・壊れた窓は含めない。
import { expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({ wins: [] as unknown[], main: {} as unknown }));
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => h.wins } }));
vi.mock('../../../src/main/windows/main-window', () => ({
  getMainWindow: () => h.main,
  getMainSurfaces: async () => [{ x: 1400, y: 300, width: 464, height: 680 }],
}));

import { selfSurfaces } from '../../../src/main/computer/self-surfaces';

const win = (bounds: { x: number; y: number; width: number; height: number }, o: { visible?: boolean; minimized?: boolean; focusable?: boolean; destroyed?: boolean } = {}) => ({
  getBounds: () => bounds,
  isVisible: () => o.visible ?? true,
  isMinimized: () => o.minimized ?? false,
  isFocusable: () => o.focusable ?? true,
  isDestroyed: () => o.destroyed ?? false,
});

test('見えている普通の窓だけを足し、クリックを通す窓・隠れた窓は足さない', async () => {
  const main = win({ x: 1000, y: 0, width: 920, height: 1032 });
  h.main = main;
  const settings = { x: 200, y: 100, width: 560, height: 720 };
  h.wins = [
    main, // メインの窓は部品の四角で見る（窓全体は透明な所を含むので足さない）
    win(settings),
    win({ x: 0, y: 0, width: 2560, height: 1600 }, { focusable: false }), // 光の枠・AI のカーソル
    win({ x: 5, y: 5, width: 100, height: 100 }, { visible: false }),
    win({ x: 6, y: 6, width: 100, height: 100 }, { minimized: true }),
    win({ x: 7, y: 7, width: 100, height: 100 }, { destroyed: true }),
  ];
  expect(await selfSurfaces()).toEqual([{ x: 1400, y: 300, width: 464, height: 680 }, settings]);
});
