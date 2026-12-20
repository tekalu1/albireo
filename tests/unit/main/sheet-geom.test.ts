import { expect, it } from 'vitest';
import { SHEET, sheetRect } from '../../../src/main/settings/sheet-geom';
import { fromPlace, layoutFor, openDir, panelRectFor, type Rect } from '../../../src/main/windows/main-geom';

function overlaps(a: Rect, b: Rect) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

for (const [width, height] of [[1707, 1067], [1920, 1080]]) {
  for (const corner of ['tr', 'tl', 'br', 'bl'] as const) {
    it(`${width}×${height} の ${corner} で設定の板が星・最大の吹き出し・入力欄の確保領域に重ならない`, () => {
      const wa = { x: -width, y: 0, width, height };
      const display = { id: 1, workArea: wa };
      const { orb } = fromPlace({ display: 1, corner, dx: 32, dy: 24 }, [display], display);
      const dir = openDir(orb, wa);
      const panel = panelRectFor(orb, dir, wa);
      const { win } = layoutFor(orb, dir, wa);
      // .co-col は窓の端から 16、星から 12。高さは窓いっぱいまで見込む。
      const bubble = { ...win, x: dir.x === 'left' ? win.x + 16 : orb.x + orb.width + 12, width: 340 };
      const sheet = sheetRect(wa, panel, win, dir);
      expect(sheet.width).toBe(480);
      expect(sheet.height).toBe(720);
      expect(sheet.x).toBeGreaterThanOrEqual(wa.x);
      expect(sheet.x + sheet.width).toBeLessThanOrEqual(wa.x + width);
      expect(sheet.y).toBeGreaterThanOrEqual(wa.y);
      expect(sheet.y + sheet.height).toBeLessThanOrEqual(height);
      const board = { ...sheet, x: sheet.x + SHEET.pad, width: SHEET.w };
      for (const part of [orb, bubble, panel]) expect(overlaps(board, part)).toBe(false);
    });
  }
}

it('左右が狭いときは星の下で高さを縮める', () => {
  const wa = { x: 0, y: 0, width: 800, height: 1024 };
  const orb = { x: 704, y: 24, width: 64, height: 64 };
  const dir = openDir(orb, wa);
  const { win } = layoutFor(orb, dir, wa);
  const sheet = sheetRect(wa, panelRectFor(orb, dir, wa), win, dir);
  expect(sheet.height).toBeLessThan(720);
  expect(sheet.y + SHEET.pad).toBe(win.y + win.height + SHEET.gap);
  expect(sheet.y + sheet.height).toBe(wa.height);
});

it('画面中央で開く側が狭いときは反対側を使い、上下にも入らないときだけ幅を縮める', () => {
  for (const width of [1280, 800]) {
    const wa = { x: 0, y: 0, width, height: 720 };
    const orb = { x: width / 2 - 32, y: 24, width: 64, height: 64 };
    const dir = openDir(orb, wa);
    const { win } = layoutFor(orb, dir, wa);
    const sheet = sheetRect(wa, panelRectFor(orb, dir, wa), win, dir);
    expect(sheet.x + SHEET.pad).toBe(win.x + win.width + SHEET.gap);
    expect(sheet.x + sheet.width).toBeLessThanOrEqual(width);
    expect(sheet.width).toBe(width === 1280 ? 480 : 348);
  }
});
