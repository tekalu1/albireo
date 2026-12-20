// screen_annotate の引数の読み取りと座標の変換（割合・直前の screenshot の画素・Windows の拡大率）
import { describe, expect, test } from 'vitest';
import { dipConverter, isFraction, parseAnnotate, toBoardMarks, type Frame } from '../../../src/main/computer/screen-marks';

const display = { x: 0, y: 0, width: 1440, height: 900 };

describe('parseAnnotate', () => {
  test('既定は replace・赤。label は前後の空白を落とす', () => {
    const r = parseAnnotate({ title: 't', marks: [{ shape: 'rect', x: 1, y: 2, w: 3, h: 4, label: '  ここ  ' }] });
    expect(r.mode).toBe('replace');
    expect(r.marks[0]).toEqual({ shape: 'rect', color: 'red', x: 1, y: 2, w: 3, h: 4, label: 'ここ' });
  });
  test('形に要るものが無ければ、直し方の分かる言葉で断る', () => {
    expect(() => parseAnnotate({ marks: [] })).toThrow(/1 to 20/);
    expect(() => parseAnnotate({ marks: Array.from({ length: 21 }, () => ({ shape: 'circle', x: 0, y: 0, w: 1, h: 1 })) })).toThrow(/1 to 20/);
    expect(() => parseAnnotate({ marks: [{ shape: 'star', x: 0, y: 0 }] })).toThrow(/shape/);
    expect(() => parseAnnotate({ marks: [{ shape: 'rect', x: 0, y: 0 }] })).toThrow(/needs w and h/);
    expect(() => parseAnnotate({ marks: [{ shape: 'arrow', x: 0, y: 0 }] })).toThrow(/x2 and y2/);
    expect(() => parseAnnotate({ marks: [{ shape: 'pencil', x: 0, y: 0 }] })).toThrow(/points/);
    expect(() => parseAnnotate({ marks: [{ shape: 'comment', x: 0, y: 0 }] })).toThrow(/label/);
    expect(() => parseAnnotate({ marks: [{ shape: 'rect', x: 0, y: 0, w: 1, h: 1, color: 'teal' }] })).toThrow(/color/);
    expect(() => parseAnnotate({ mode: 'draw', marks: [{ shape: 'underline', x: 0, y: 0, w: 1 }] })).toThrow(/mode/);
    expect(() => parseAnnotate({ marks: [{ shape: 'pencil', x: 0, y: 0, points: [[1, 2, 3]] }] })).toThrow(/points/);
    expect(() => parseAnnotate({ marks: [{ shape: 'rect', x: '1', y: 0, w: 1, h: 1 }] })).toThrow(/x must be a number/);
  });
  test('説明の見出し（comment 以外の label）は 1 行・14 字まで。超えたら 13 字と …。comment の札は 48 字まで', () => {
    const one = (label: string, shape = 'rect') => parseAnnotate({ marks: [{ shape, x: 0, y: 0, w: 1, h: 1, label }] }).marks[0]!.label;
    expect(one('患者の照合')).toBe('患者の照合');
    expect(one('あいうえおかきくけこさしすせ')).toBe('あいうえおかきくけこさしすせ');
    expect(one('あいうえおかきくけこさしすせそ')).toBe('あいうえおかきくけこさしす…');
    expect(one('一覧を\n照合')).toBe('一覧を 照合');
    const long = 'あ'.repeat(60);
    expect([...one(long, 'comment')!]).toHaveLength(48);
    expect(one(long, 'comment')!.endsWith('…')).toBe(true);
  });
  test('point は線を描かない指す先（x・y だけでも受ける）', () => {
    expect(parseAnnotate({ marks: [{ shape: 'point', x: 10, y: 20, w: 30, h: 40 }] }).marks[0]).toMatchObject({ shape: 'point', x: 10, y: 20 });
  });
  test('8 色と 6 つの形を受ける', () => {
    for (const color of ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'ink']) {
      expect(parseAnnotate({ marks: [{ shape: 'underline', x: 0, y: 0, w: 1, color }] }).marks[0]!.color).toBe(color);
    }
    const all = parseAnnotate({ mode: 'append', marks: [
      { shape: 'pencil', x: 0, y: 0, points: [[0, 0], [1, 1]] },
      { shape: 'rect', x: 0, y: 0, w: 1, h: 1 },
      { shape: 'circle', x: 0, y: 0, w: 1, h: 1 },
      { shape: 'arrow', x: 0, y: 0, x2: 1, y2: 1 },
      { shape: 'underline', x: 0, y: 0, w: 1 },
      { shape: 'comment', x: 0, y: 0, label: 'a' },
    ] });
    expect(all.mode).toBe('append');
    expect(all.marks.map((m) => m.shape)).toEqual(['pencil', 'rect', 'circle', 'arrow', 'underline', 'comment']);
  });
});

describe('toBoardMarks', () => {
  test('値が全部 0〜1 なら画面の割合（窓の DIP）', () => {
    const [m] = toBoardMarks(parseAnnotate({ marks: [{ shape: 'rect', x: 0.5, y: 0.25, w: 0.1, h: 0.2 }] }).marks, { bounds: display });
    expect(m).toMatchObject({ x: 720, y: 225, w: 144, h: 180 });
  });
  test('1 を超えれば直前の screenshot の画像の画素（縮めた撮影の scale を戻す）', () => {
    // Mac の 1440×900（point）を 0.5 倍で撮った 720×450 の画像
    const f: Frame = { bounds: display, shot: { scale: 0.5, origin: { x: 0, y: 0 }, width: 720, height: 450 } };
    const [rect, arrow, pencil] = toBoardMarks(parseAnnotate({ marks: [
      { shape: 'rect', x: 100, y: 50, w: 20, h: 10 },
      { shape: 'arrow', x: 10, y: 10, x2: 360, y2: 225 },
      { shape: 'pencil', x: 0, y: 0, points: [[2, 4], [700, 440]] },
    ] }).marks, f);
    expect(rect).toMatchObject({ x: 200, y: 100, w: 40, h: 20 });
    expect(arrow).toMatchObject({ x: 20, y: 20, x2: 720, y2: 450 });
    expect(pencil!.points).toEqual([[4, 8], [1400, 880]]);
  });
  test('2 枚目の画面（左上が 0 でない）では、窓の左上を引く', () => {
    const second = { x: 1440, y: -200, width: 1920, height: 1080 };
    const f: Frame = { bounds: second, shot: { scale: 0.8, origin: { x: 1440, y: -200 }, width: 1536, height: 864 } };
    const [m] = toBoardMarks(parseAnnotate({ marks: [{ shape: 'circle', x: 800, y: 400, w: 80, h: 40 }] }).marks, f);
    expect(m).toMatchObject({ x: 1000, y: 500, w: 100, h: 50 });
  });
  test('Windows の物理画素は DIP に直す（150% の画面）', () => {
    const dip = { x: 0, y: 0, width: 1707, height: 960 };
    const toDip = dipConverter('win32', (p) => ({ x: p.x / 1.5, y: p.y / 1.5 }));
    // 2560×1440 の物理画素を 0.6125 倍で撮った 1568×882
    const f: Frame = { bounds: dip, shot: { scale: 0.6125, origin: { x: 0, y: 0 }, width: 1568, height: 882 }, toDip };
    const [m] = toBoardMarks(parseAnnotate({ marks: [{ shape: 'rect', x: 784, y: 441, w: 98, h: 49 }] }).marks, f);
    expect(m!.x).toBeCloseTo(853.3, 0);
    expect(m!.y).toBeCloseTo(480, 0);
    expect(m!.w).toBeCloseTo(106.7, 0);
    expect(m!.h).toBeCloseTo(53.3, 0);
  });
  test('撮影が無ければ、1 を超える値は窓の DIP のまま。Mac の変換はそのまま', () => {
    const [m] = toBoardMarks(parseAnnotate({ marks: [{ shape: 'underline', x: 300, y: 200, w: 120 }] }).marks, { bounds: display, toDip: dipConverter('darwin') });
    expect(m).toMatchObject({ x: 300, y: 200, w: 120 });
    expect(dipConverter('darwin', () => ({ x: 0, y: 0 }))({ x: 5, y: 6 })).toEqual({ x: 5, y: 6 });
  });
  test('割合かどうかは印ごと（1 つでも 1 を超えれば画素）', () => {
    const { marks } = parseAnnotate({ marks: [{ shape: 'rect', x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, { shape: 'rect', x: 0.2, y: 0.2, w: 50, h: 0.5 }] });
    expect(marks.map(isFraction)).toEqual([true, false]);
  });
});
