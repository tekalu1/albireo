// @vitest-environment jsdom
// 印の置き場所（@shared/content-anchor.mjs の findAnchor）。rect・circle の targetText は、語句を含む見た目の塊ごと囲む
import { describe, expect, it } from 'vitest';
import { findAnchor } from '../../src/shared/content-anchor.mjs';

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
