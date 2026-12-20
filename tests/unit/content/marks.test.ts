// AI の印（8 色・全種類の窓・ステップ解説）の単体の試験。窓（electron）に頼らない部分（形・整え・描き方・SVG・HTML の受け手）を見る。
import { describe, expect, it } from 'vitest';
import { MARK_COLORS, type ContentMark } from '../../../src/shared/content';
import { markGeometry, markIndexOf } from '../../../src/shared/content-marks';
import { readFileSync } from 'node:fs';
import { applyDraw, focusOf, MARK_HEX, markedSvg, normalizeMarks, normalizeStep, type MarkState } from '../../../src/main/content/marks';
import { htmlMarksScript, withMarksScript } from '../../../src/main/content/html-marks';

const UNIT = { pad: 4, head: 12, reach: 32 };
const img = { w: 600, h: 400, mime: 'image/png', bytes: Buffer.from('x') };

describe('8 色', () => {
  it('Pleiad の書き込みの 8 色（INK_COLORS）と同じ並び', () => {
    // ink.ts は DOM の型を使うので、main 側の型検査に入れないよう文字で読む
    const src = readFileSync(new URL('../../../src/pleiad/web/ui/preview/ink.ts', import.meta.url), 'utf8');
    const ink = /INK_COLORS = \[([^\]]+)\]/.exec(src)![1]!.split(',').map((c) => c.trim().replace(/'/g, ''));
    expect([...MARK_COLORS]).toEqual(ink);
    expect(Object.keys(MARK_HEX).sort()).toEqual([...MARK_COLORS].sort());
  });
});

describe('印を整える（normalizeMarks）', () => {
  it('色は 8 色に、知らない色は red に。知らない形は捨てる', () => {
    const marks = normalizeMarks([
      { shape: 'rect', x: 0.1, y: 0.1, w: 0.2, h: 0.2, color: 'blue' },
      { shape: 'rect', x: 0.1, y: 0.1, color: 'gold' },
      { shape: 'star', x: 1, y: 1 },
    ]);
    expect(marks.map((m) => m.color)).toEqual(['blue', 'red']);
  });
  it('行・セレクター・語句・えんぴつの置き場所を残し、置き場所の無い印は捨てる', () => {
    const marks = normalizeMarks([
      { shape: 'rect', line: 42, endLine: 50 },
      { shape: 'underline', selector: 'h2:nth-of-type(2)' },
      { shape: 'circle', targetText: 'トークン検証' },
      { shape: 'pencil', points: [[0.1, 0.1], [0.2, 0.3], ['x', 1]] },
      { shape: 'pencil' },
      { shape: 'arrow' },
      { shape: 'comment', line: 3, label: 'ここで検証' },
    ]);
    expect(marks).toHaveLength(5);
    expect(marks[0]).toMatchObject({ line: 42, endLine: 50 });
    expect(marks[1]!.selector).toBe('h2:nth-of-type(2)');
    expect(marks[2]!.targetText).toBe('トークン検証');
    expect(marks[3]!.points).toEqual([[0.1, 0.1], [0.2, 0.3]]);
    expect(marks[4]).toMatchObject({ shape: 'comment', label: 'ここで検証' });
  });
  it('endLine が line より前なら捨てる', () => {
    expect(normalizeMarks([{ shape: 'rect', line: 10, endLine: 4 }])[0]!.endLine).toBeUndefined();
  });
});

describe('ステップ（normalizeStep）', () => {
  it('current と total が要る。null は消す、無ければ変えない', () => {
    expect(normalizeStep({ current: 2, total: 4, title: 'トークン検証ロジック' })).toEqual({ current: 2, total: 4, title: 'トークン検証ロジック' });
    expect(normalizeStep({ current: 9, total: 4 })).toEqual({ current: 4, total: 4 });
    expect(normalizeStep(null)).toBeNull();
    expect(normalizeStep(undefined)).toBeUndefined();
    expect(normalizeStep({ current: 1 })).toBeUndefined();
  });
});

describe('描き方（applyDraw）', () => {
  const a: ContentMark = { shape: 'rect', line: 1, color: 'red' };
  const b: ContentMark = { shape: 'circle', line: 5, color: 'green', label: '戻り値' };
  it('append は足し、送る先は新しく描いた最初の印', () => {
    const s: MarkState = {};
    applyDraw(s, [a], {});
    applyDraw(s, [b], { mode: 'append' });
    expect(s.marks).toEqual([a, b]);
    expect(s.focusIndex).toBe(1);
    expect(s.scroll).toBe(true);
    expect(s.drawSeq).toBe(2);
    expect(s.focus).toBe('line 5（戻り値）');
  });
  it('replace は前の印を消して描き、step を覚える', () => {
    const s: MarkState = { marks: [a] };
    applyDraw(s, [b], { mode: 'replace', step: { current: 2, total: 4, title: 'トークン検証' } });
    expect(s.marks).toEqual([b]);
    expect(s.focusIndex).toBe(0);
    expect(s.step).toEqual({ current: 2, total: 4, title: 'トークン検証' });
  });
  it('clear は全部消し、送らない。step: null でステップを消す', () => {
    const s: MarkState = { marks: [a, b], step: { current: 1, total: 2 }, focus: 'line 1' };
    applyDraw(s, [b], { mode: 'clear', step: null });
    expect(s.marks).toBeUndefined();
    expect(s.scroll).toBe(false);
    expect(s.step).toBeUndefined();
    expect(s.focus).toBeUndefined();
  });
  it('scroll: false なら送らない。step を省けば変えない', () => {
    const s: MarkState = { step: { current: 3, total: 4 } };
    applyDraw(s, [a], { scroll: false });
    expect(s.scroll).toBe(false);
    expect(s.step).toEqual({ current: 3, total: 4 });
  });
});

describe('戻る所の要約（focusOf）', () => {
  it('行・セレクター・語句・座標', () => {
    expect(focusOf([{ shape: 'rect', line: 42, endLine: 50 }])).toBe('line 42-50');
    expect(focusOf([{ shape: 'rect', selector: '#submit' }])).toBe('selector #submit');
    expect(focusOf([{ shape: 'rect', targetText: '料金' }])).toBe('「料金」');
    expect(focusOf([{ shape: 'rect', x: 0.2, y: 0.3 }])).toBe('x 0.2, y 0.3');
    expect(focusOf([])).toBeUndefined();
  });
});

describe('印の形（markGeometry）', () => {
  it('行・要素の箱を大きめの余白で囲み（文字に重ねない）、札は枠の右上の角に置く', () => {
    const g = markGeometry({ shape: 'rect', line: 3 }, { x: 100, y: 200, w: 300, h: 22 }, { w: 800, h: 2000 }, UNIT);
    expect(g.paths).toHaveLength(1);
    // 行の指定は横を pad×2（8）、縦を 1 だけ離し、上下の隣行の文字に線を乗せない
    expect(g.paths[0]).toMatch(/^M96 199H404A4 4 0 0 1 408 203V219/);
    expect(g.area).toEqual({ x: 100, y: 200, w: 300, h: 22 });
    expect(g.tag).toEqual([416, 211]);
    expect(g.tagAlign).toBe('left');
  });
  it('表の枠は隣の行や列に広がらない', () => {
    const row = { x: 10, y: 60, w: 580, h: 28, table: true };
    const g = markGeometry({ shape: 'rect', selector: 'tbody tr' }, row, img, UNIT);
    expect(g.paths[0]).toContain('M14 60H586A4 4 0 0 1 590 64');
    expect(g.paths[0]).toContain('586 88H14');
  });
  it('表の矢印は同じ行から短く指し、読み上げの基準は数字そのもの。右端では向きを替える', () => {
    const m = { shape: 'arrow', targetText: '21.50' } as const;
    const text = { x: 100, y: 60, w: 40, h: 16 };
    const g = markGeometry(m, { ...text, table: true }, img, UNIT);
    expect(g.paths[0]).toBe('M156 68L144 68');
    expect(g.area).toEqual(text);
    const edge = markGeometry(m, { ...text, x: 560, table: true }, img, UNIT);
    expect(edge.paths[0]).toBe('M544 68L556 68');
    expect(edge.tagAlign).toBe('right');
  });
  it('座標だけの枠は pad の余白、札は文書の右の端を越えない', () => {
    const g = markGeometry({ shape: 'rect', x: 700, y: 10, w: 100, h: 20 }, null, { w: 800, h: 600 }, UNIT);
    expect(g.paths[0]).toMatch(/^M700 6H/);
    expect(g.tag).toEqual([800, 6]);
    expect(g.tagAlign).toBe('right');
  });
  it('point は線を描かない（指す先だけ）', () => {
    const g = markGeometry({ shape: 'point', line: 3 }, { x: 100, y: 200, w: 300, h: 22 }, { w: 800, h: 2000 }, UNIT);
    expect(g.paths).toEqual([]);
    expect(g.area).toEqual({ x: 100, y: 200, w: 300, h: 22 });
  });
  it('座標は 0〜1 なら全体の割合、1 より大きいと px', () => {
    const g = markGeometry({ shape: 'rect', x: 0.5, y: 10, w: 0.25, h: 20 }, null, { w: 800, h: 600 }, UNIT);
    expect(g.area).toEqual({ x: 400, y: 10, w: 200, h: 20 });
  });
  it('矢印は線と矢じりの 2 本。終わりが無ければ行の右から指す', () => {
    const g = markGeometry({ shape: 'arrow', line: 1 }, { x: 50, y: 100, w: 200, h: 20 }, { w: 800, h: 600 }, UNIT);
    expect(g.paths).toHaveLength(2);
    expect(g.paths[0]).toContain('L254 110');
  });
  it('えんぴつは滑らかな曲線（Q）で、点は箱の中の割合', () => {
    const g = markGeometry({ shape: 'pencil', selector: 'h2', points: [[0, 0], [0.5, 1], [1, 0]] }, { x: 0, y: 0, w: 100, h: 50 }, { w: 800, h: 600 }, UNIT);
    expect(g.paths[0]).toMatch(/^M0 0Q50 50 75 25L100 0$/);
  });
  it('comment は線が無く、札だけ', () => {
    const g = markGeometry({ shape: 'comment', x: 10, y: 20, label: 'ここ' }, null, { w: 800, h: 600 }, UNIT);
    expect(g.paths).toEqual([]);
    expect(g.tag).toEqual([10, 20]);
  });
  it('右の端に入らない札は内側へ寄せる', () => {
    const g = markGeometry({ shape: 'rect', selector: 'td' }, { x: 600, y: 100, w: 190, h: 20 }, { w: 800, h: 600 }, UNIT);
    expect(g.tagAlign).toBe('right');
  });
});

describe('画像に描き込む SVG（markedSvg）', () => {
  it('8 色・えんぴつ・コメントの札・白い縁取りを描く', () => {
    const svg = markedSvg(img, [
      { shape: 'rect', x: 0.1, y: 0.1, w: 0.2, h: 0.2, color: 'blue', label: '見出し' },
      { shape: 'pencil', points: [[10, 10], [50, 80], [90, 10]], color: 'green' },
      { shape: 'comment', x: 300, y: 200, label: 'ここを直す', color: 'purple' },
      { shape: 'circle', line: 3 },
    ]);
    expect(svg).toContain(`stroke="${MARK_HEX.blue}"`);
    expect(svg).toContain(`stroke="${MARK_HEX.green}"`);
    expect(svg).toContain(`fill="${MARK_HEX.purple}"`);
    expect(svg).toContain('stroke="#ffffff"');
    expect(svg).toContain('Q50 80');
    expect(svg).toContain('ここを直す');
    expect(svg).toContain('>見出し</text>');
    // 番号は線のある印だけ（comment と座標の無い印は数えない）
    expect(svg).toContain('>2</text>');
    expect(svg).not.toContain('>3</text>');
  });
  it('矢印の見出しと丸い番号を一緒に移し、画像の文字を避ける', () => {
    const marks: ContentMark[] = [{ shape: 'arrow', x: 295, y: 150, x2: 220, y2: 150, label: 'Rate' }];
    // 画像の右半分は文字で埋まっている。番号も見出しもその左に収める。
    const detail = { cols: 2, rows: 1, cells: Uint8Array.of(0, 1) };
    const svg = markedSvg(img, marks, detail);
    expect(svg).toContain('>1</text>');
    expect(svg).toContain('>Rate</text>');
    expect(Number(/<circle cx="([^"]+)"/.exec(svg)![1])).toBeLessThan(300);
    expect(Number(/<text x="([^"]+)"[^>]*>Rate/.exec(svg)![1])).toBeLessThan(300);
    detail.cells.fill(1);
    const dense = markedSvg(img, marks, detail);
    expect(dense).not.toContain('<circle');
    expect(dense).toContain('M295 150L220 150');
  });
  it('色を省くと赤', () => {
    expect(markedSvg(img, [{ shape: 'underline', x: 10, y: 10, w: 100, h: 0 }])).toContain(`stroke="${MARK_HEX.red}"`);
  });
});

describe('HTML の受け手', () => {
  it('</body> の前に入れ、文法として読める', () => {
    const html = withMarksScript('<!doctype html><html><body><h1>題</h1></body></html>', 'http://app.example');
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toMatch(/<script data-albireo-ai>[\s\S]*<\/script><\/body><\/html>$/);
    const src = htmlMarksScript('http://app.example').replace(/^<script data-albireo-ai>/, '').replace(/<\/script>$/, '');
    expect(() => new Function(src)).not.toThrow();
  });
  it('</body> が無ければ末尾に足す', () => {
    expect(withMarksScript('<p>x</p>', 'http://a')).toMatch(/^<p>x<\/p><script/);
  });
});

describe('説明の見出しと話している印', () => {
  it('comment 以外の label は 1 行・14 字まで（超えたら …）。comment の札の文は切らない', () => {
    const [a, b, c] = normalizeMarks([
      { shape: 'rect', line: 1, label: 'あいうえおかきくけこさしすせそ' },
      { shape: 'point', line: 2, label: '短い' },
      { shape: 'comment', line: 3, label: 'あいうえおかきくけこさしすせそたちつてと' },
    ]);
    expect(a!.label).toBe('あいうえおかきくけこさしす…');
    expect(b).toMatchObject({ shape: 'point', label: '短い' });
    expect(c!.label).toBe('あいうえおかきくけこさしすせそたちつてと');
  });
  it('描き直すと指していた番号を外す（足すときは保つ）', () => {
    const s: MarkState = { activeIndex: 2 };
    applyDraw(s, [{ shape: 'rect', line: 1 }], { mode: 'append' });
    expect(s.activeIndex).toBe(2);
    applyDraw(s, [{ shape: 'rect', line: 1 }], { mode: 'replace' });
    expect(s.activeIndex).toBeNull();
  });
  it('番号（comment を除いた順）から印の添字を引く', () => {
    const marks = [{ shape: 'comment' }, { shape: 'rect' }, { shape: 'comment' }, { shape: 'point' }] as ContentMark[];
    expect(markIndexOf(marks, 1)).toBe(1);
    expect(markIndexOf(marks, 2)).toBe(3);
    expect(markIndexOf(marks, 3)).toBe(-1);
  });
});
