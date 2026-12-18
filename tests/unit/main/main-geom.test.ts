// 星を動かす置き場の計算（承認済み 2026-12-18。mockups/albireo-movable-ux.html の ToBe-A）：向きの反転・吸い付き・収める・窓の中の位置・隠す・覚える
import { expect, it } from 'vitest';
import {
  clampRect, fromPlace, GEOM, hiddenLayout, homeOrb, isPlace, layoutFor, openDir, orbAtPanel, orbFromPanel, panelRectFor,
  snapRect, tabRect, toPlace,
} from '../../../src/main/windows/main-geom';

const wa = { x: 0, y: 0, width: 1920, height: 1032 };
const orbAt = (x: number, y: number) => ({ x, y, width: 64, height: 64 });
const right = (r: { x: number; width: number }) => r.x + r.width;
const bottom = (r: { y: number; height: number }) => r.y + r.height;

it('右半分なら左へ、下半分なら上へ開く。ちょうど真ん中は右下と同じ扱い', () => {
  expect(openDir(homeOrb(wa), wa)).toEqual({ x: 'left', y: 'up' });
  expect(openDir(orbAt(32, 24), wa)).toEqual({ x: 'right', y: 'down' });
  expect(openDir(orbAt(1800, 24), wa)).toEqual({ x: 'left', y: 'down' });
  expect(openDir(orbAt(32, 900), wa)).toEqual({ x: 'right', y: 'up' });
  // 中心がちょうど真ん中（960, 516）
  expect(openDir(orbAt(960 - 32, 516 - 32), wa)).toEqual({ x: 'left', y: 'up' });
  expect(openDir(orbAt(960 - 33, 516 - 33), wa)).toEqual({ x: 'right', y: 'down' });
});

it('端から「余白＋24」の内で離すと余白の位置へ吸い付き、外ならその場（作業領域の中へ収めるだけ）', () => {
  // 左の端から 32+24=56 の内
  expect(snapRect(orbAt(56, 400), wa)).toEqual({ ...orbAt(32, 400), snapped: true });
  expect(snapRect(orbAt(57, 400), wa)).toEqual({ ...orbAt(57, 400), snapped: false });
  // 下の端から 24+24=48 の内
  expect(snapRect(orbAt(600, 1032 - 64 - 48), wa)).toEqual({ ...orbAt(600, 1032 - 64 - 24), snapped: true });
  expect(snapRect(orbAt(600, 1032 - 64 - 49), wa).snapped).toBe(false);
  // 四隅
  expect(snapRect(orbAt(1920 - 64 - 40, 10), wa)).toEqual({ ...orbAt(1920 - 64 - 32, 24), snapped: true });
  // 主の画面が左上でない作業領域
  const wb = { x: -1280, y: 200, width: 1280, height: 800 };
  expect(snapRect(orbAt(-1270, 210), wb)).toEqual({ ...orbAt(-1280 + 32, 200 + 24), snapped: true });
});

it('作業領域の中へ端から 8 空けて収め、大きすぎる四角は左上を合わせる', () => {
  expect(clampRect(orbAt(-50, 2000), wa)).toEqual(orbAt(8, 1032 - 8 - 64));
  expect(clampRect(orbAt(-50, -50), wa, 0)).toEqual(orbAt(0, 0));
  expect(clampRect({ x: 50, y: 50, width: 3000, height: 3000 }, wa)).toEqual({ x: 8, y: 8, width: 3000, height: 3000 });
});

it('開いた画面は星の角に付き、端でも切れない（作業領域の中へ収める）', () => {
  expect(panelRectFor(homeOrb(wa), { x: 'left', y: 'up' }, wa)).toEqual({ x: 1920 - 32 - 380, y: 1032 - 24 - 520, width: 380, height: 520 });
  expect(panelRectFor(orbAt(32, 24), { x: 'right', y: 'down' }, wa)).toEqual({ x: 32, y: 24, width: 380, height: 520 });
  // 星が上の端に近く、下へ開いても下の端で切れない小さな作業領域
  const small = { x: 0, y: 0, width: 1024, height: 600 };
  const p = panelRectFor(orbAt(100, 300), { x: 'right', y: 'down' }, small);
  expect(bottom(p)).toBeLessThanOrEqual(600 - 8);
  expect(p.x).toBe(100);
});

it('開いた画面を動かした後の星は、画面の中心がある側の角へ。引いている間は向きを変えずに角へ付ける', () => {
  const p = { x: 1000, y: 400, width: 380, height: 520 };
  expect(orbFromPanel(p, wa)).toEqual(orbAt(1380 - 64, 920 - 64)); // 中心が右下
  expect(orbFromPanel({ ...p, x: 100, y: 50 }, wa)).toEqual(orbAt(100, 50)); // 中心が左上
  expect(orbAtPanel(p, { x: 'right', y: 'down' })).toEqual(orbAt(1000, 400));
  expect(orbAtPanel(p, { x: 'left', y: 'up' })).toEqual(orbAt(1380 - 64, 920 - 64));
});

it('窓は星と開いた画面が入る所に置き、中身の位置は付け根の辺から測る。窓が作業領域より大きければ縮める', () => {
  const home = layoutFor(homeOrb(wa), { x: 'left', y: 'up' }, wa);
  expect(home.win).toEqual({ x: 1920 - 464, y: 1032 - 680, width: 464, height: 680 });
  expect(home.orb).toEqual({ x: 32, y: 24 });
  expect(home.panel).toEqual({ x: 32, y: 24 });
  expect(home.toastFlip).toBe(false);
  const tl = layoutFor(orbAt(32, 24), { x: 'right', y: 'down' }, wa);
  expect(tl.win).toEqual({ x: 0, y: 0, width: 464, height: 680 });
  expect(tl.orb).toEqual({ x: 32, y: 24 });
  // 星・開いた画面が窓の中に入る
  for (const [o, d] of [[orbAt(700, 300), { x: 'right', y: 'down' }], [orbAt(1500, 900), { x: 'left', y: 'up' }], [orbAt(8, 960), { x: 'right', y: 'up' }]] as const) {
    const l = layoutFor(o, d, wa);
    const p = panelRectFor(o, d, wa);
    for (const r of [o, p]) {
      expect(r.x).toBeGreaterThanOrEqual(l.win.x);
      expect(right(r)).toBeLessThanOrEqual(right(l.win));
      expect(r.y).toBeGreaterThanOrEqual(l.win.y);
      expect(bottom(r)).toBeLessThanOrEqual(bottom(l.win));
    }
  }
  // 作業領域が窓より低い（拡大率 250%）：窓を縮め、作業領域の外へ出さない
  const low = { x: 0, y: 0, width: 1024, height: 612 };
  const l = layoutFor(homeOrb(low), { x: 'left', y: 'up' }, low);
  expect(l.win.height).toBe(612);
  expect(l.win.y).toBe(0);
  expect(l.toastFlip).toBe(false); // 612 なら開いた画面の上に知らせがちょうど入る
  // さらに低いと、開いた画面の上に知らせが入らないので窓の端の内側に重ねて出す印
  const lower = { x: 0, y: 0, width: 1024, height: 580 };
  expect(layoutFor(homeOrb(lower), { x: 'left', y: 'up' }, lower).toastFlip).toBe(true);
});

it('隠すと近い左右の端にタブだけ残し、タブの縦は星の中心に合わせる', () => {
  const h = hiddenLayout(orbAt(1500, 300), wa);
  expect(h.side).toBe('right');
  expect(right(h.win)).toBe(1920);
  const t = tabRect(h);
  expect(t).toEqual({ x: 1920 - GEOM.TAB.w, y: 300 + 32 - 28, width: 18, height: 56 });
  const l = hiddenLayout(orbAt(40, 1000), wa);
  expect(l.side).toBe('left');
  expect(l.win.x).toBe(0);
  const lt = tabRect(l);
  expect(lt.x).toBe(0);
  expect(bottom(lt)).toBeLessThanOrEqual(1032 - 8); // 下の端でも切れない
});

it('置き場は画面の id・近い角・角からの距離で覚え、同じ場所へ戻す', () => {
  const d = { id: 7, workArea: wa };
  const pl = toPlace(orbAt(1500, 100), d);
  expect(pl).toEqual({ display: 7, corner: 'tr', dx: 1920 - 1564, dy: 100 });
  expect(fromPlace(pl, [d], d).orb).toEqual(orbAt(1500, 100));
  expect(toPlace(homeOrb(wa), d)).toEqual({ display: 7, corner: 'br', dx: 32, dy: 24 });
});

it('覚えた画面が無ければ主の画面の同じ角へ。作業領域の外になれば 8 空けて収め、壊れた設定は定位置へ', () => {
  const main = { id: 1, workArea: wa };
  const sub = { id: 2, workArea: { x: 1920, y: 0, width: 2560, height: 1400 } };
  const pl = toPlace(orbAt(1920 + 2560 - 200, 1400 - 150), sub);
  expect(pl.corner).toBe('br');
  // ほかの画面がある
  expect(fromPlace(pl, [main, sub], main)).toEqual({ orb: orbAt(1920 + 2560 - 200, 1400 - 150), display: sub });
  // ほかの画面を外した：主の画面の右下の同じ距離
  expect(fromPlace(pl, [main], main)).toEqual({ orb: orbAt(1920 - 200, 1032 - 150), display: main });
  // 解像度が下がって距離が作業領域を超えた
  const far = { display: 1, corner: 'tl' as const, dx: 5000, dy: 5000 };
  expect(fromPlace(far, [main], main).orb).toEqual(orbAt(1920 - 8 - 64, 1032 - 8 - 64));
  // 壊れた・無い
  expect(fromPlace(undefined, [main], main).orb).toEqual(homeOrb(wa));
  expect(fromPlace({ display: 1, corner: 'zz', dx: 1, dy: 1 } as never, [main], main).orb).toEqual(homeOrb(wa));
  expect(isPlace({ display: 1, corner: 'bl', dx: Number.NaN, dy: 0 })).toBe(false);
});
