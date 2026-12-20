// @vitest-environment jsdom
// 印の置き場所（@shared/content-anchor.mjs の findAnchor）。rect・circle の targetText は、語句を含む見た目の塊ごと囲む
import { afterEach, describe, expect, it, vi } from 'vitest';
import { findAnchor, positionTags } from '../../src/shared/content-anchor.mjs';

/** jsdom は配置をしないので、要素ごとに箱を決めておく */
function boxed(el: Element, left: number, top: number, width: number, height: number) {
  (el as HTMLElement).getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
}

function page() {
  document.body.innerHTML = '<main id="root"><div class="wrap"><p id="p1">前半で<b>一覧</b>を読み取り、処方と照合します。</p><li id="l1">1人なら自動で実行します。</li></div></main>';
  const root = document.getElementById('root')!;
  boxed(root, 0, 0, 800, 2000);
  boxed(root.querySelector('.wrap')!, 0, 0, 800, 2000);
  boxed(document.getElementById('p1')!, 10, 100, 600, 40);
  boxed(document.getElementById('l1')!, 10, 200, 600, 24);
  // 語句だけの箱（Range）
  document.createRange = (() => {
    const r = new Range();
    r.getBoundingClientRect = () => ({ left: 50, top: 205, width: 60, height: 16, right: 110, bottom: 221, x: 50, y: 205, toJSON: () => ({}) }) as DOMRect;
    return r;
  }) as typeof document.createRange;
  return root;
}

it('表の line は見出しから、tbody の nth-child は本文から数える。固有の語句なら直接そのセルを囲む', () => {
  const root = page();
  root.innerHTML = '<table><thead><tr><th>Rate</th></tr></thead><tbody><tr><td>14.80</td></tr><tr><td>21.50</td></tr><tr><td>12.20</td></tr></tbody></table>';
  root.querySelectorAll('tr').forEach((row, i) => {
    boxed(row, 0, i * 30, 300, 30);
    boxed(row.cells[0]!, 0, i * 30, 120, 30);
  });
  const row = findAnchor(root, { line: 3 }, null);
  expect(row).toMatchObject({ top: 60, table: true });
  expect(findAnchor(root, { selector: 'tbody tr:nth-child(2)' }, null)).toEqual(row);
  expect(findAnchor(root, { selector: 'table tr:nth-child(3)' }, null)?.top).toBe(90);
  expect(findAnchor(root, { shape: 'rect', targetText: '21.50' }, null)).toMatchObject({ top: 60, width: 120, table: true });
});

describe('positionTags', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  function sample() {
    const root = page();
    root.innerHTML = '<p>21.50</p><div><svg><g></g></svg><span data-ai-tag="arrow">1<span data-caption> · Rate</span></span></div>';
    const layer = root.querySelector('div')!;
    const tag = layer.querySelector('span')!;
    const caption = tag.querySelector('span')!;
    boxed(layer.querySelector('g')!, 30, 10, 20, 10);
    tag.getBoundingClientRect = () => new DOMRect(54, 5, caption.style.display === 'none' ? 20 : 60, 20);
    const range = new Range();
    const text = new DOMRect(80, 0, 80, 30);
    range.getClientRects = () => [text] as unknown as DOMRectList;
    vi.spyOn(document, 'createRange').mockReturnValue(range);
    const place = () => positionTags(root, layer, new DOMRect(0, 0, 160, 30), 1, 4);
    return { tag, caption, text, place };
  }

  it('矢印と隣の文字の間に番号だけ入るときは見出しを畳み、空きが戻れば再表示する', () => {
    const { tag, caption, text, place } = sample();
    place();
    expect(caption.style.display).toBe('none');
    expect(tag.style.visibility).not.toBe('hidden');
    text.x = 130;
    place();
    expect(caption.style.display).toBe('');
    expect(tag.style.visibility).not.toBe('hidden');
  });

  it('見出しの無い番号も、隣の数字に重なれば空いている側に寄せる', () => {
    const { tag, caption, place } = sample();
    caption.remove();
    boxed(tag, 68, 5, 20, 20);
    place();
    expect(tag.style.visibility).not.toBe('hidden');
    expect(tag.style.translate).toBe('-12px 0px');
  });

  it('番号が入らなければ文字を優先し、番号を振り直さない', () => {
    const { tag, text, place } = sample();
    text.x = 60;
    place();
    expect(tag.style.visibility).toBe('hidden');
    expect(tag.textContent).toBe('1 · Rate');
  });
});

describe('findAnchor の塊への持ち上げ', () => {
  it('rect・circle の targetText は語句を含む最も内側の塊（段落・項目）の箱', () => {
    const root = page();
    expect(findAnchor(root, { shape: 'rect', targetText: '自動で実行' }, null)).toEqual({ left: 10, top: 200, width: 600, height: 24 });
    expect(findAnchor(root, { shape: 'circle', targetText: '照合' }, null)).toEqual({ left: 10, top: 100, width: 600, height: 40 });
  });
  it('ほかの形（下線・矢印）は語句だけの箱のまま', () => {
    const root = page();
    expect(findAnchor(root, { shape: 'underline', targetText: '自動で実行' }, null)).toEqual({ left: 50, top: 205, width: 60, height: 16 });
  });
});
