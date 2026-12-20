// AI の印の置き場所（行・要素・語句）を文書の中で探す。持ち主：単位 E。
// タブの中のページの AI の層（src/renderer/pleiad-adapter/AiLayer.tsx）と、HTML の iframe の中の層（src/main/content/html-marks.ts が
// 関数の文字のまま iframe に入れる）の両方が使う。iframe へ toString で渡すので、外の名前（import・ほかの関数・定数）を中で使わないこと。

/**
 * 印（ContentMark）の置き場所の箱を、画面の座標（getBoundingClientRect と同じ。left・top・width・height）で返す。見つからなければ null。
 * root は探す範囲、skip は探さない要素（AI の層そのもの）。
 * @param {Element} root
 * rect・circle の targetText は、語句だけでなく、それを含む最も内側の見た目の塊（段落・項目・行・節）の箱にする（意味のまとまりを囲む）。
 * @param {{ shape?: string; line?: number; endLine?: number; selector?: string; targetText?: string }} m
 * @param {Element | null} skip
 * @returns {{ left: number; top: number; width: number; height: number } | null}
 */
export function findAnchor(root, m, skip) {
  const own = (el) => !!skip && (el === skip || skip.contains(el));
  const union = (rects) => {
    const list = rects.filter((r) => r && (r.width > 0 || r.height > 0));
    if (!list.length) return null;
    const left = Math.min(...list.map((r) => r.left)), top = Math.min(...list.map((r) => r.top));
    const right = Math.max(...list.map((r) => r.right ?? r.left + r.width)), bottom = Math.max(...list.map((r) => r.bottom ?? r.top + r.height));
    return { left, top, width: right - left, height: bottom - top };
  };
  // 行: コードの行（Pleiad の FilePreviewContent の #line-<番号>）。字の所だけを横の範囲にする。無ければ表の行（tr）
  if (typeof m.line === 'number' && m.line >= 1) {
    const end = typeof m.endLine === 'number' && m.endLine > m.line ? m.endLine : m.line;
    const rows = [];
    for (let n = m.line; n <= end; n++) {
      const el = root.querySelector(`#line-${n}`);
      if (el) rows.push(el);
    }
    if (rows.length) {
      const box = union(rows.map((el) => el.getBoundingClientRect()));
      const code = union(rows.map((el) => el.querySelector('code')).filter(Boolean).map((el) => el.getBoundingClientRect()));
      if (box && code && code.width > 0) return { left: code.left, top: box.top, width: code.width, height: box.height };
      return box;
    }
    const trs = [...root.querySelectorAll('tr')].filter((el) => !own(el));
    if (trs.length >= m.line) return union(trs.slice(m.line - 1, end).map((el) => el.getBoundingClientRect()));
  }
  if (m.selector) {
    try {
      const el = [...root.querySelectorAll(m.selector)].find((e) => !own(e));
      if (el) return union([el.getBoundingClientRect()]);
    } catch { /* セレクターの書き方が違う。次の手がかりへ */ }
  }
  if (m.targetText) {
    const needle = String(m.targetText).trim();
    const doc = root.ownerDocument;
    if (needle && doc) {
      const fold = (s) => s.replace(/\s+/g, ' ').toLowerCase();
      const enclose = m.shape === 'rect' || m.shape === 'circle';
      const BLOCK = 'section,article,figure,tr,li,blockquote,pre,details,td,th,p,h1,h2,h3,h4,h5,h6,.source-line,div';
      // 囲む印の塊（root そのもの・root の外・本文の全体は塊にしない）
      const blockOf = (el) => {
        const b = el.closest(BLOCK);
        if (!b || b === root || !root.contains(b) || own(b) || b.tagName === 'BODY' || b.tagName === 'HTML') return null;
        return b;
      };
      // 1 つの文字の塊の中にあれば、その語句だけの箱（下線や丸がちょうど語句に掛かる）
      const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (!parent || own(parent) || parent.closest('script,style,noscript,template')) continue;
        const data = node.data;
        let at = data.indexOf(needle);
        if (at < 0) at = data.toLowerCase().indexOf(needle.toLowerCase());
        if (at < 0) continue;
        if (enclose) {
          const block = blockOf(parent);
          const box = block && union([block.getBoundingClientRect()]);
          if (box) return box;
        }
        const range = doc.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + needle.length);
        const box = union([range.getBoundingClientRect()]);
        if (box) return box;
      }
      // 塊をまたぐ語句（太字を挟むなど）は、それを含む最も内側の塊（見出し・段落・項目・表のます）
      const blocks = [...root.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,td,th,dt,dd,blockquote,pre,figcaption,caption,summary,label,button,a,.source-line')]
        .filter((el) => !own(el) && fold(el.textContent ?? '').includes(fold(needle)));
      const inner = blocks.find((el) => !blocks.some((o) => o !== el && el.contains(o)));
      if (inner) return union([inner.getBoundingClientRect()]);
    }
  }
  return null;
}
