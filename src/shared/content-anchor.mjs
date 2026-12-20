// AI の印の置き場所（行・要素・語句）を文書の中で探す。持ち主：単位 E。
// タブの中のページの AI の層（src/renderer/pleiad-adapter/AiLayer.tsx）と、HTML の iframe の中の層（src/main/content/html-marks.ts が
// 関数の文字のまま iframe に入れる）の両方が使う。iframe へ toString で渡すので、外の名前（import・ほかの関数・定数）を中で使わないこと。

/**
 * 印（ContentMark）の置き場所の箱を、画面の座標（getBoundingClientRect と同じ。left・top・width・height）で返す。見つからなければ null。
 * root は探す範囲、skip は探さない要素（AI の層そのもの）。
 * @param {Element} root
 * rect・circle の targetText は、語句だけでなく、それを含む最も内側の見た目の塊（段落・項目・行・節）の箱にする（意味のまとまりを囲む）。
 * @param {{ shape?: string; x?: number; y?: number; x2?: number; y2?: number; line?: number; endLine?: number; selector?: string; targetText?: string }} m
 * @param {Element | null} skip
 * @returns {{ left: number; top: number; width: number; height: number; table?: boolean } | null}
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
  // 表は行・セル自体に余白がある。枠を隣の行や列まで広げないよう、描画側にも知らせる。
  const tableBox = (rows) => {
    // 行やセルを指定した矢印は、隣の列や文書の外からではなく、そのセルの文字のすぐ横から指す。
    const el = rows[0];
    if (m.shape === 'arrow' && [m.x, m.y, m.x2, m.y2].every((v) => v === undefined)) {
      const cell = el.matches('tr') ? [...el.cells].find((c) => c.textContent.trim()) : el;
      if (cell) {
        const range = root.ownerDocument.createRange();
        range.selectNodeContents(cell);
        const text = union([range.getBoundingClientRect()]);
        if (text) return { ...text, table: true };
      }
    }
    const box = union(rows.map((row) => row.getBoundingClientRect()));
    return box && { ...box, table: true };
  };
  const boxOf = (el) => el.matches('tr,td,th') ? tableBox([el]) : union([el.getBoundingClientRect()]);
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
    if (trs.length >= m.line) return tableBox(trs.slice(m.line - 1, end));
  }
  if (m.selector) {
    try {
      const el = [...root.querySelectorAll(m.selector)].find((e) => !own(e));
      if (el) return boxOf(el);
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
          const box = block && boxOf(block);
          if (box) return box;
        }
        const range = doc.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + needle.length);
        const box = union([range.getBoundingClientRect()]);
        if (box) return parent.closest('td,th') ? { ...box, table: true } : box;
      }
      // 塊をまたぐ語句（太字を挟むなど）は、それを含む最も内側の塊（見出し・段落・項目・表のます）
      const blocks = [...root.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,td,th,dt,dd,blockquote,pre,figcaption,caption,summary,label,button,a,.source-line')]
        .filter((el) => !own(el) && fold(el.textContent ?? '').includes(fold(needle)));
      const inner = blocks.find((el) => !blocks.some((o) => o !== el && el.contains(o)));
      if (inner) return boxOf(inner);
    }
  }
  return null;
}

/**
 * プレビューと HTML の札を、描画後の文字の隙間へ寄せる。測るときは画面の px、動かすときだけ文書の px。
 * 札は線と同じ順。番号の後ろの見出しは、近くに収まらないときだけ畳む。
 * @param {Element} root
 * @param {Element} layer
 * @param {DOMRect} bounds
 * @param {number} zoom
 * @param {number} gap
 */
export function positionTags(root, layer, bounds, zoom, gap) {
  const tags = [...layer.querySelectorAll('[data-ai-tag]')];
  if (!tags.length || !zoom || !gap) return;
  for (const tag of tags) {
    tag.style.translate = '';
    tag.style.visibility = '';
    const caption = tag.querySelector('[data-caption]');
    if (caption) caption.style.display = '';
  }
  const boxes = tags.map((tag) => tag.getBoundingClientRect());
  const ink = [...layer.querySelectorAll('svg > g')].map((g) => g.getBoundingClientRect());
  const occupied = [];
  const doc = root.ownerDocument;
  const range = doc.createRange();
  // 長い表やコードは札の近くの行だけ文字を測る。セルの箱には余白が含まれるので、文字列の実寸を使う。
  const { SHOW_ELEMENT, SHOW_TEXT, FILTER_ACCEPT, FILTER_SKIP, FILTER_REJECT } = NodeFilter;
  const walker = doc.createTreeWalker(root, SHOW_ELEMENT | SHOW_TEXT, (node) => {
    if (node.nodeType === Node.TEXT_NODE) return node.data.trim() ? FILTER_ACCEPT : FILTER_SKIP;
    if (node === layer || node.matches('script,style,noscript,template')) return FILTER_REJECT;
    if (node.matches('tr,.source-line')) {
      const r = node.getBoundingClientRect();
      if (!boxes.some((b) => r.top < b.bottom + b.height * 2 && r.bottom > b.top - b.height * 2)) return FILTER_REJECT;
    }
    return FILTER_SKIP;
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) if (r.width && r.height) occupied.push(r);
  }
  const margin = gap / 2;
  const collides = (a, b) => a.left < b.right + margin && b.left < a.right + margin
    && a.top < b.bottom + margin && b.top < a.bottom + margin;
  const place = (i, box) => {
    const tag = tags[i];
    const { width, height } = box;
    const x = Math.max(bounds.left + margin, Math.min(box.left, bounds.right - margin - width));
    const y = Math.max(bounds.top + margin, Math.min(box.top, bounds.bottom - margin - height));
    // 枠の角には自分の札を置ける。矢印は先端も軸も空けておく。
    const blocks = ink.filter((r, j) => (i !== j || tag.dataset.aiTag === 'arrow') && (r.width || r.height));
    const fits = (left, top) => {
      const r = new DOMRect(left, top, width, height);
      if (r.left < bounds.left + margin || r.top < bounds.top + margin || r.right > bounds.right - margin || r.bottom > bounds.bottom - margin) return false;
      if (occupied.some((b) => collides(r, b)) || blocks.some((b) => collides(r, b))) return false;
      tag.style.translate = `${(left - box.left) / zoom}px ${(top - box.top) / zoom}px`;
      occupied.push(r);
      return true;
    };
    if (fits(x, y)) return true;
    for (let d = gap; d <= height * 1.5; d += gap) {
      if (fits(x - d, y) || fits(x + d, y) || fits(x, y - d) || fits(x, y + d)) return true;
    }
    return false;
  };
  const compact = [];
  tags.forEach((tag, i) => {
    if (place(i, boxes[i])) return;
    const caption = tag.querySelector('[data-caption]');
    if (caption) { caption.style.display = 'none'; compact.push(i); }
    else if (tag.dataset.aiTag === 'comment') occupied.push(boxes[i]);
    else tag.style.visibility = 'hidden';
  });
  for (const i of compact) {
    if (!place(i, tags[i].getBoundingClientRect())) tags[i].style.visibility = 'hidden';
  }
}
