// 画面の一時ホワイトボードの絵（SVG）と幾何（星の目の向き・縮み絵の切り出し）
import { describe, expect, test } from 'vitest';
import type { ScreenMark } from '../../../src/shared/computer';
import { screenDetail } from '../../../src/shared/screen-detail';
import { boardSvg, inkBox, inkHit, lookAt, markBox, thumbCrop, topInkHit, union, wrapLabel, type BoardStyle } from '../../../src/shared/screen-board';

const style: BoardStyle = {
  colors: { red: 'R', orange: 'O', yellow: 'Y', green: 'G', blue: 'B', purple: 'P', pink: 'K', ink: 'I' },
  paper: 'W', edge: 'E', text: 'T', stroke: 4, halo: 8, rim: 1, head: 16,
  font: 14, padX: 8, padY: 4, radius: 10, gap: 8, ring: 2, pillMax: 240, family: 'Inter, "Noto Sans JP"',
};
const size = { w: 1000, h: 600 };

describe('lookAt', () => {
  test('星から見た向きを -1〜1 にする（右・下が正）', () => {
    expect(lookAt({ x: 200, y: 100 }, { x: 100, y: 100 })).toEqual({ x: 1, y: 0 });
    const v = lookAt({ x: 0, y: 0 }, { x: 300, y: 400 });
    expect(v.x).toBeCloseTo(-0.6);
    expect(v.y).toBeCloseTo(-0.8);
    expect(lookAt({ x: 100, y: 100 }, { x: 100, y: 100 })).toEqual({ x: 0, y: 0 });
  });
});

describe('thumbCrop', () => {
  test('線の周りを元の縦横比で切り出す。小さな線でも幅は元の 35% は入れる', () => {
    const c = thumbCrop({ x: 500, y: 300, w: 10, h: 10 }, 1000, 600);
    expect(c.w).toBeCloseTo(350);
    expect(c.w / c.h).toBeCloseTo(1000 / 600);
    expect(c.x + c.w / 2).toBeCloseTo(505);
  });
  test('端の線は絵の中に収める。線が無ければ絵全体', () => {
    const c = thumbCrop({ x: 990, y: 590, w: 10, h: 10 }, 1000, 600);
    expect(c.x + c.w).toBeCloseTo(1000);
    expect(c.y + c.h).toBeCloseTo(600);
    expect(thumbCrop(null, 1000, 600)).toEqual({ x: 0, y: 0, w: 1000, h: 600 });
  });
  test('大きな線は線の周り（余白 60%）', () => {
    const c = thumbCrop({ x: 0, y: 0, w: 500, h: 100 }, 1000, 600);
    expect(c.w).toBeCloseTo(800);
  });
});

describe('boardSvg', () => {
  test('線は外の縁・白い縁取り・色の線の 3 重で、角は丸い', () => {
    const svg = boardSvg({ ai: [{ shape: 'rect', color: 'blue', x: 10, y: 20, w: 100, h: 50 }], human: [] }, size, style);
    expect(svg.match(/<rect /g)).toHaveLength(3);
    expect(svg).toContain('stroke="E" stroke-width="10"');
    expect(svg).toContain('stroke="W" stroke-width="8"');
    expect(svg).toContain('stroke="B" stroke-width="4"');
    expect(svg).toContain('stroke-linecap="round" stroke-linejoin="round"');
    expect(svg).toContain('viewBox="0 0 1000 600"');
  });
  test('6 つの形と人の線をすべて描く。矢印は頭の線も 3 重', () => {
    const ai: ScreenMark[] = [
      { shape: 'pencil', color: 'red', x: 0, y: 0, points: [[0, 0], [10, 10]] },
      { shape: 'circle', color: 'green', x: 10, y: 10, w: 40, h: 20 },
      { shape: 'arrow', color: 'orange', x: 0, y: 0, x2: 100, y2: 0 },
      { shape: 'underline', color: 'purple', x: 10, y: 10, w: 80 },
      { shape: 'comment', color: 'pink', x: 50, y: 50, label: 'ここを押す' },
    ];
    const svg = boardSvg({ ai, human: [{ t: 'line', c: 'ink', pts: [[1, 1], [2, 2]] }, { t: 'rect', c: 'yellow', x: 5, y: 5, w: 5, h: 5 }] }, size, style);
    for (const cls of ['mk mk-pencil', 'mk mk-circle', 'mk mk-arrow', 'mk mk-underline', 'mk mk-comment', 'ink']) expect(svg).toContain(`class="${cls}"`);
    expect(svg.match(/<ellipse /g)).toHaveLength(3);
    const arrow = svg.slice(svg.indexOf('mk-arrow'), svg.indexOf('mk-underline'));
    expect(arrow.match(/<path /g)).toHaveLength(6);
    expect(svg).toContain('>ここを押す</text>');
    // 人の線は AI の印の上（後ろに書く）
    expect(svg.indexOf('class="ink"')).toBeGreaterThan(svg.indexOf('mk-comment'));
  });
  test('札は文字を逃がし、画面の中に置く。焼き込みでは出す大きさだけを替える', () => {
    const svg = boardSvg({ ai: [{ shape: 'rect', color: 'red', x: 980, y: 0, w: 10, h: 10, label: '<b>"&' }], human: [] }, size, style, { w: 2000, h: 1200 });
    expect(svg).toContain('&lt;b&gt;&quot;&amp;');
    expect(svg).toContain('width="2000" height="1200" viewBox="0 0 1000 600"');
    expect(svg).toContain('font-family="Inter, &quot;Noto Sans JP&quot;"');
    const x = Number(/<g class="pill"><rect x="([\d.]+)"/.exec(svg)![1]);
    expect(x).toBeLessThan(1000);
  });
  test('長い札は行に分け、4 行を超えたら … で切る。改行は残す', () => {
    const lines = wrapLabel('あ'.repeat(100), 14, 140);
    expect(lines).toHaveLength(4);
    expect(lines[3]!.endsWith('…')).toBe(true);
    expect(wrapLabel('short', 14, 140)).toEqual(['short']);
    expect(wrapLabel('一行目\n二行目', 14, 140)).toEqual(['一行目', '二行目']);
  });
  test('人のコメントは AI と同じ白い札で、改行を残す。hotHuman だけ縁取りが太い', () => {
    const human = [{ t: 'comment' as const, c: 'blue' as const, x: 200, y: 200, text: '一行目\n二行目' }];
    const svg = boardSvg({ ai: [], human }, size, style);
    expect(svg).toContain('class="ink ink-comment"');
    expect(svg).toContain('>一行目</text>');
    expect(svg).toContain('>二行目</text>');
    expect(svg).not.toContain('mk-comment');
    const hot = boardSvg({ ai: [], human, hotHuman: 0 }, size, style);
    expect(hot).toContain('stroke="E" stroke-width="20"');
    expect(hot).toContain('stroke="W" stroke-width="17"');
    // 札の囲みは指す点だけでなく文字の入った札も含める（縮み絵で字が切れない）
    const box = inkBox(human[0]!, style, size);
    expect(box.h).toBeGreaterThan(40);
    expect(box.w).toBeGreaterThan(40);
  });
});

describe('人の書き込みの当たり', () => {
  test('線の両側 8px・枠は縁だけに当たり、内側は下のアプリを押せる', () => {
    const line = { t: 'line' as const, c: 'red' as const, pts: [[100, 100], [200, 100]] };
    expect(inkHit(line, { x: 150, y: 108 }, size, style)).toBe(true);
    expect(inkHit(line, { x: 150, y: 109 }, size, style)).toBe(false);
    const rect = { t: 'rect' as const, c: 'red' as const, x: 100, y: 100, w: 100, h: 100 };
    expect(inkHit(rect, { x: 150, y: 150 }, size, style)).toBe(false);
    expect(inkHit(rect, { x: 100, y: 150 }, size, style)).toBe(true);
    expect(inkHit(rect, { x: 108, y: 150 }, size, style)).toBe(true);
  });
  test('コメントは札と引き出し線に当たり、重なった所は後から描いた物に当たる', () => {
    const comment = { t: 'comment' as const, c: 'blue' as const, x: 200, y: 200, text: 'ここ' };
    expect(inkHit(comment, { x: 200, y: 200 }, size, style)).toBe(true);
    expect(inkHit(comment, { x: 216, y: 170 }, size, style)).toBe(true);
    expect(inkHit(comment, { x: 500, y: 500 }, size, style)).toBe(false);
    const old = { t: 'line' as const, c: 'red' as const, pts: [[90, 100], [210, 100]] };
    const later = { t: 'line' as const, c: 'blue' as const, pts: [[90, 105], [210, 105]] };
    expect(topInkHit([old, later], { x: 150, y: 104 }, size, style)).toBe(1);
    expect(topInkHit([old, later], { x: 150, y: 92 }, size, style)).toBe(0);
  });
});

describe('箱', () => {
  test('印と線の囲み（負の幅も直す）', () => {
    expect(markBox({ shape: 'rect', color: 'red', x: 100, y: 100, w: -20, h: 10 })).toEqual({ x: 80, y: 100, w: 20, h: 10 });
    expect(markBox({ shape: 'arrow', color: 'red', x: 10, y: 50, x2: 0, y2: 0 })).toEqual({ x: 0, y: 0, w: 10, h: 50 });
    expect(inkBox({ t: 'line', c: 'red', pts: [[3, 4], [1, 9]] })).toEqual({ x: 1, y: 4, w: 2, h: 5 });
    expect(union([{ x: 0, y: 0, w: 1, h: 1 }, { x: 5, y: 5, w: 1, h: 1 }])).toEqual({ x: 0, y: 0, w: 6, h: 6 });
    expect(union([])).toBeNull();
  });
});

// 説明の印を文字に重ねない（余白・番号の札・薄くする）。承認済みの改修（指差しの不具合の修正）
describe('説明の印（番号・余白・話している印）', () => {
  const padded: BoardStyle = { ...style, aiPad: 12, dim: 0.16 };
  const three: ScreenMark[] = [
    { shape: 'rect', color: 'red', x: 100, y: 100, w: 200, h: 80, label: '患者の照合' },
    { shape: 'rect', color: 'blue', x: 400, y: 100, w: 200, h: 80, label: '1人なら自動実行' },
    { shape: 'circle', color: 'green', x: 100, y: 300, w: 200, h: 80, label: '迷ったら安全停止' },
  ];

  test('aiPad は rect・circle の枠を外へ広げ、画面の端で止める', () => {
    const svg = boardSvg({ ai: [{ shape: 'rect', color: 'red', x: 100, y: 100, w: 200, h: 80 }], human: [] }, size, padded);
    expect(svg).toContain('x="88" y="88" width="224" height="104"');
    const edge = boardSvg({ ai: [{ shape: 'rect', color: 'red', x: 0, y: 0, w: 50, h: 50 }], human: [] }, size, padded);
    expect(edge).toContain('x="0" y="0" width="62" height="62"');
  });

  const tags = (svg: string) => Array.from(svg.matchAll(/class="mk-tag"><rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/g),
    ([, x, y, w, h]) => ({ x: Number(x), y: Number(y), w: Number(w), h: Number(h) }));

  test('撮影の倍率が違っても隣の列の文字を避け、薄い罫線は余白として使う', () => {
    const ai: ScreenMark[] = [{ shape: 'rect', color: 'red', x: 400, y: 180, w: 80, h: 30, label: 'Rate off' }];
    const pixels = new Uint8Array(500 * 300 * 4).fill(255);
    // 窓の半分の解像度。左に薄い罫線、右に文字の縦線（区画の境目に合わせる）。
    for (let y = 70; y < 130; y++) {
      const i = (y * 500 + 180) * 4;
      pixels.fill(218, i, i + 4);
      pixels.fill(0, i + 80 * 4, i + 84 * 4);
    }
    const detail = screenDetail(pixels, 500, 300);
    const layers = { ai, human: [], numbered: true };
    expect(tags(boardSvg(layers, size, padded))[0]!.x).toBeGreaterThan(480);
    const svg = boardSvg({ ...layers, detail }, size, padded);
    expect(svg).toContain('>1 · Rate off<');
    const tag = tags(svg)[0]!;
    expect(tag.x + tag.w).toBeLessThan(400);
  });

  test('画面の端・後の印・先に置いた札・パレット・人の線を避け、読み上げても動かさない', () => {
    const ai: ScreenMark[] = [
      { shape: 'rect', color: 'red', x: 0, y: 0, w: 120, h: 30, label: 'First' },
      { shape: 'rect', color: 'green', x: 150, y: 0, w: 120, h: 30, label: 'Next' },
      { shape: 'rect', color: 'blue', x: 0, y: 122, w: 120, h: 30, label: 'Third' },
    ];
    const layers = { ai, numbered: true, reserved: [{ x: 290, y: 0, w: 200, h: 42 }],
      human: [{ t: 'rect' as const, x: 140, y: 110, w: 200, h: 50, c: 'red' as const }] };
    const placed = tags(boardSvg(layers, size, padded));
    expect(placed).toHaveLength(3);
    expect(placed).toEqual(tags(boardSvg({ ...layers, activeIndex: 3 }, size, padded)));
    for (const p of placed) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeGreaterThan(42);
      expect(p.x + p.w).toBeLessThan(size.w);
      expect(p.y + p.h).toBeLessThan(size.h);
    }
    expect(placed[0]!.y + placed[0]!.h).toBeLessThan(placed[2]!.y);
    expect(placed[2]!.y).toBeGreaterThan(164);
  });

  test('辺のすぐ外に札が入らないときは、印の間の通り道にだけ引き出し線を引く', () => {
    const ai: ScreenMark[] = [{ shape: 'rect', color: 'red', x: 0, y: 0, w: 80, h: 60, label: 'Cost' }];
    const reserved = [{ x: 86, y: 0, w: 50, h: 22 }, { x: 86, y: 38, w: 50, h: 22 }];
    const render = () => boardSvg({ ai, numbered: true, human: [], reserved }, { w: 320, h: 60 }, style);
    const svg = render();
    expect(svg).toContain('>1 · Cost<');
    expect(tags(svg)[0]!.x).toBeGreaterThan(136);
    expect(svg).toContain('<path d="M80 30L');
    reserved.push({ x: 86, y: 22, w: 50, h: 16 });
    expect(render()).not.toContain('mk-tag');
  });

  test('狭ければ見出しを番号だけにし、それも入らなければ線だけを残す', () => {
    const ai: ScreenMark[] = [{ shape: 'rect', color: 'red', x: 0, y: 0, w: 70, h: 35, label: 'Long heading' }];
    const render = (w: number) => boardSvg({ ai, numbered: true, human: [] }, { w, h: 60 }, padded);
    expect(render(130)).toContain('>1</text>');
    expect(render(90)).not.toContain('mk-tag');
    expect(render(90)).toContain('fill="none"');
  });

  test('横長の丸は文字の四隅を切らず、隣の行の枠まで広がらない', () => {
    const ai: ScreenMark[] = [
      { shape: 'circle', color: 'red', x: 100, y: 100, w: 300, h: 30 },
      { shape: 'rect', color: 'blue', x: 100, y: 150, w: 300, h: 30 },
    ];
    const svg = boardSvg({ ai, human: [] }, size, padded);
    expect(svg).not.toContain('<ellipse');
    expect(svg.match(/fill="none"/g)).toHaveLength(6);
    const outlines = Array.from(svg.matchAll(/<rect x="[^"]+" y="([^"]+)" width="[^"]+" height="([^"]+)"/g),
      ([, y, h]) => ({ y: Number(y), bottom: Number(y) + Number(h) }));
    expect(outlines[0]!.bottom).toBeGreaterThan(130);
    expect(outlines[0]!.bottom).toBeLessThan(outlines[3]!.y);
    expect(outlines[3]!.y).toBeLessThan(150);
  });

  test('numbered は枠の外に「番号 見出し」の札を出す（point と comment には番号を付けない）', () => {
    const svg = boardSvg({ ai: [...three, { shape: 'point', color: 'red', x: 10, y: 10, w: 10, h: 10 }], human: [], numbered: true }, size, padded);
    expect(svg).toContain('>1 · 患者の照合<');
    expect(svg).toContain('>2 · 1人なら自動実行<');
    expect(svg).toContain('>3 · 迷ったら安全停止<');
    expect(svg).not.toContain('>4');
  });

  test('activeIndex は話している印だけを残し、ほかを 0.16 に薄くする', () => {
    const svg = boardSvg({ ai: three, human: [], numbered: true, activeIndex: 2 }, size, padded);
    expect(svg.match(/class="mk-dim" opacity="0.16"/g)).toHaveLength(2);
    expect(svg.match(/class="mk-active" opacity="1"/g)).toHaveLength(1);
    expect(svg.indexOf('mk-active')).toBeLessThan(svg.indexOf('>2 · 1人なら自動実行<'));
    // 範囲の外・null は薄くしない
    expect(boardSvg({ ai: three, human: [], activeIndex: 9 }, size, padded)).not.toContain('mk-dim');
    expect(boardSvg({ ai: three, human: [], activeIndex: null }, size, padded)).not.toContain('mk-dim');
  });

  test('point は線を描かず、箱だけを持つ（指す先）', () => {
    expect(boardSvg({ ai: [{ shape: 'point', color: 'red', x: 10, y: 10, w: 40, h: 20 }], human: [] }, size, style)).not.toMatch(/<path|<rect|<ellipse/);
    expect(markBox({ shape: 'point', color: 'red', x: 10, y: 10, w: 40, h: 20 })).toEqual({ x: 10, y: 10, w: 40, h: 20 });
  });
});
