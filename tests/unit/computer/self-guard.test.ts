// AI の PC 操作が Albireo 自身へ入らない（src/main/computer/self-guard.ts）。
// 断るのは「Albireo 自身の見えている UI の四角の上の点」と「前面が Albireo のときのキー入力」。
// 点の下の窓を OS に聞く方式は、メインの窓がポインターの位置しだいでクリックを通す・通さないを切り替えるので使わない。
import { describe, expect, test } from 'vitest';
import { createSelfGuard, inside, pointsOf, type Point, type Rect } from '../../../src/main/computer/self-guard';

const PANEL: Rect = { x: 1400, y: 300, width: 464, height: 680 };
const BUBBLE: Rect = { x: 1000, y: 800, width: 300, height: 80 };
const SETTINGS: Rect = { x: 200, y: 100, width: 560, height: 720 };

function guard({ surfaces = [PANEL, BUBBLE, SETTINGS], scale = 1, cursor = null, foregroundSelf = false }: {
  surfaces?: Rect[]; scale?: number; cursor?: Point | null; foregroundSelf?: boolean;
} = {}) {
  const calls = { cursor: 0, foreground: 0, surfaces: 0 };
  const g = createSelfGuard({
    surfaces: async () => { calls.surfaces++; return surfaces; },
    toDip: p => ({ x: p.x / scale, y: p.y / scale }),
    cursor: async () => { calls.cursor++; return cursor; },
    foregroundIsSelf: async () => { calls.foreground++; return foregroundSelf; },
  });
  return { g, calls };
}
const click = (x: number, y: number) => ({ actions: [{ type: 'click', x, y }] });

describe('座標の操作', () => {
  test('断った部品名と拡大率を反映した論理座標の範囲を返す', async () => {
    const panel = { ...PANEL, name: 'panel' };
    const { g } = guard({ surfaces: [panel], scale: 2 });
    await expect(g.check('input', click(3000, 800))).rejects.toThrow(/panel.*DIP.*1400, 300.*464.*680.*computer_elements/);
  });

  test('パネル・吹き出し・ほかの窓の上の点は、appAt でも input でも断る', async () => {
    const { g } = guard();
    for (const p of [{ x: 1500, y: 500 }, { x: 1100, y: 830 }, { x: 300, y: 200 }]) {
      await expect(g.check('appAt', p)).rejects.toThrowError(/Albireo 自身の窓/);
      await expect(g.check('input', click(p.x, p.y))).rejects.toThrowError(/Albireo 自身の窓/);
    }
  });

  test('見えている UI の外（窓の透明な所）の点は通す。カーソルの位置は見ない', async () => {
    const { g, calls } = guard({ cursor: { x: 1500, y: 500 } }); // カーソルはパネルの上。点はその外
    await expect(g.check('appAt', { x: 900, y: 500 })).resolves.toBeUndefined();
    await expect(g.check('input', click(900, 500))).resolves.toBeUndefined();
    expect(calls.cursor).toBe(0);
  });

  test('カーソルが離れていて、メインの窓がクリックを通す状態でも、パネルの上の点は断る', async () => {
    const { g } = guard({ cursor: { x: 10, y: 10 } });
    await expect(g.check('input', click(1500, 500))).rejects.toThrowError(/Albireo 自身の窓/);
  });

  test('drag・move・scroll・down・up の座標も見る。drag は始点も終点も', async () => {
    const { g } = guard();
    const at = (type: string) => g.check('input', { actions: [{ type, x: 1500, y: 500 }] });
    for (const type of ['move', 'scroll', 'down', 'up']) await expect(at(type)).rejects.toThrowError(/Albireo 自身の窓/);
    const from = { x: 900, y: 500 }, to = { x: 1500, y: 500 };
    await expect(g.check('input', { actions: [{ type: 'drag', from, to }] })).rejects.toThrowError(/Albireo 自身の窓/);
    await expect(g.check('input', { actions: [{ type: 'drag', from: to, to: from }] })).rejects.toThrowError(/Albireo 自身の窓/);
    await expect(g.check('input', { actions: [{ type: 'drag', from, to: { x: 950, y: 520 } }] })).resolves.toBeUndefined();
  });

  test('座標の無い click は、いまのカーソルの位置で見る', async () => {
    const over = guard({ cursor: { x: 1500, y: 500 } });
    await expect(over.g.check('input', { actions: [{ type: 'click' }] })).rejects.toThrowError(/Albireo 自身の窓/);
    const away = guard({ cursor: { x: 900, y: 500 } });
    await expect(away.g.check('input', { actions: [{ type: 'click' }] })).resolves.toBeUndefined();
  });

  test('座標は物理画素。拡大率 200% なら DIP に直して四角と比べる', async () => {
    const { g } = guard({ scale: 2 });
    await expect(g.check('appAt', { x: 3000, y: 1000 })).rejects.toThrowError(/Albireo 自身の窓/); // DIP (1500, 500)
    await expect(g.check('appAt', { x: 1000, y: 100 })).resolves.toBeUndefined();                  // DIP (500, 50)。画素のままなら設定の窓の上
  });

  test('Mac も同じ判定（点の単位は point で変換なし。appAt が自分の pid を除いて self を返さなくても断る）', async () => {
    const { g } = guard({ scale: 1 });
    await expect(g.check('input', click(1500, 500))).rejects.toThrowError(/Albireo 自身の窓/);
    await expect(g.check('input', click(900, 500))).resolves.toBeUndefined();
  });

  test('右と下の縁は含めない', () => {
    expect(inside({ x: 1400, y: 300 }, PANEL)).toBe(true);
    expect(inside({ x: 1864, y: 300 }, PANEL)).toBe(false);
    expect(inside({ x: 1400, y: 980 }, PANEL)).toBe(false);
  });
});

describe('キーボードの入力', () => {
  const press = { actions: [{ type: 'key', combo: 'Enter' }] };
  const typed = { actions: [{ type: 'text', text: 'こんにちは' }] };

  test('前面が Albireo 自身なら、text・key・keyDown を断る', async () => {
    const { g } = guard({ foregroundSelf: true });
    await expect(g.check('input', typed)).rejects.toThrowError(/前面の窓が Albireo の星・設定など/);
    await expect(g.check('input', press)).rejects.toThrowError(/前面の窓が Albireo の星・設定など/);
    await expect(g.check('input', { actions: [{ type: 'keyDown', combo: 'Shift' }] })).rejects.toThrowError(/前面の窓が Albireo の星・設定など/);
  });

  test('前面がほかのアプリなら通す。離す動作（keyUp）は前面を見ない', async () => {
    const other = guard({ foregroundSelf: false });
    await expect(other.g.check('input', typed)).resolves.toBeUndefined();
    const self = guard({ foregroundSelf: true });
    await expect(self.g.check('input', { actions: [{ type: 'keyUp', combo: 'Shift' }] })).resolves.toBeUndefined();
    expect(self.calls.foreground).toBe(0);
  });

  test('座標の動作だけなら、前面を聞かない', async () => {
    const { g, calls } = guard({ foregroundSelf: true });
    await expect(g.check('input', click(900, 500))).resolves.toBeUndefined();
    expect(calls.foreground).toBe(0);
  });

  test('キーボードだけの動作では、見えている UI の四角を聞かない（画面へ問い合わせない）', async () => {
    const { g, calls } = guard();
    await expect(g.check('input', { actions: [{ type: 'text', text: 'a' }] })).resolves.toBeUndefined();
    expect(calls.surfaces).toBe(0);
  });
});

describe('対象外の問い合わせ', () => {
  test('foreground・screenshot などは何も検査しない（wait_until が前面を見るだけで落ちない）', async () => {
    const { g, calls } = guard({ foregroundSelf: true });
    for (const op of ['foreground', 'screenshot', 'cursor', 'findApp', 'launch', 'displays']) await expect(g.check(op, {})).resolves.toBeUndefined();
    expect(calls).toEqual({ cursor: 0, foreground: 0, surfaces: 0 });
  });

  test('pointsOf：点・カーソル・キーボードを分けて取り出す', () => {
    expect(pointsOf('appAt', { x: 1, y: 2 })).toEqual({ points: [{ x: 1, y: 2 }], atCursor: false, keyboard: false });
    expect(pointsOf('input', { actions: [{ type: 'click' }, { type: 'text' }] })).toEqual({ points: [], atCursor: true, keyboard: true });
    expect(pointsOf('screenshot', { x: 1, y: 2 })).toEqual({ points: [], atCursor: false, keyboard: false });
  });
});
