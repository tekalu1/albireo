// HTML のタブ（Pleiad の HtmlFrame の iframe。HTML_ORIGIN の別の origin）の中に AI の印を描く小さな受け手。持ち主：単位 E。
// html-marks.ts が、この関数を文字（toString）のまま HTML の末尾に入れて配る。外の名前（import・ほかの関数・定数）を中で使わないこと
// （形を決める markGeometry と、置き場所を探す findAnchor・positionTags と、8 色の表は引数で受ける）。
// 印は文書の座標で文書の中に置く（document.documentElement の子）。HTML の中をスクロールしても、印は文書と一緒に動いてずれない。
// 人の書き込み（Pleiad の ink・comments）とは別の層で、押せない（pointer-events: none）。
// 話している箇所（albireo:ai-point の activeIndex。印に出ている番号）は、ほかの印を薄くし、矢印の指し手を滑らせ、見えない所なら送る。

/**
 * @param {string} appOrigin ページ（親）の origin。これ以外からの知らせは受けない
 * @param {Function} geometry @shared/content-marks の markGeometry
 * @param {Function} findAnchor @shared/content-anchor.mjs の findAnchor
 * @param {Function} positionTags @shared/content-anchor.mjs の positionTags
 * @param {Record<string, string>} hex 8 色の表（marks.ts の MARK_HEX）
 */
export function htmlMarksClient(appOrigin, geometry, findAnchor, positionTags, hex) {
  if (window.parent === window) return;
  const NS = 'http://www.w3.org/2000/svg';
  const unit = { pad: 4, head: 12, reach: 48 };
  let state = null;
  let scrolled = 0;
  let frame = 0;
  let layer = null;
  let ptr = null;            // 指し手（矢印）
  let ptrAt = null;          // 指し手の今の位置（文書の座標）
  let glide = 0;
  let pointScrolled = 0;
  const DIM = 0.16;
  const GLIDE = 320;
  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ensure = () => {
    if (layer && layer.isConnected) return layer;
    layer = document.createElement('div');
    layer.setAttribute('data-albireo-ai', '');
    layer.setAttribute('aria-hidden', 'true');
    layer.style.cssText = 'all:initial;position:absolute;left:0;top:0;width:0;height:0;overflow:visible;pointer-events:none;z-index:2147483647';
    document.documentElement.appendChild(layer);
    return layer;
  };
  const draw = () => {
    frame = 0;
    if (!state) return;
    const root = ensure();
    root.textContent = '';
    ptr = null;
    if (!state.marks.length) return;
    const active = Number.isInteger(state.activeIndex) && state.activeIndex >= 1 ? state.activeIndex : null;
    const de = document.documentElement, body = document.body;
    const W = Math.max(de.scrollWidth, body ? body.scrollWidth : 0, innerWidth);
    const H = Math.max(de.scrollHeight, body ? body.scrollHeight : 0, innerHeight);
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('style', 'position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible;pointer-events:none');
    root.appendChild(svg);
    let n = 0;
    let focus = null;
    let target = null;
    state.marks.forEach((m, i) => {
      const anchored = m.line !== undefined || !!m.selector || !!m.targetText;
      const r = anchored ? findAnchor(body || de, m, root) : null;
      if (anchored && !r) return;
      const anchor = r ? { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height, table: r.table } : null;
      const g = geometry(m, anchor, { w: W, h: H }, unit);
      const color = hex[m.color] || hex.red;
      const comment = m.shape === 'comment';
      if (!comment) n++;
      if (i === state.focusIndex) focus = g.area;
      if (!comment && n === active) target = g.area;
      // point は線も札も描かない（指す先だけ）
      if (m.shape === 'point') return;
      const fade = active !== null && (comment || n !== active) ? String(DIM) : '1';
      const group = document.createElementNS(NS, 'g');
      group.setAttribute('opacity', fade);
      svg.appendChild(group);
      for (const d of g.paths) {
        for (const [stroke, width, opacity] of [['#ffffff', 7, 0.9], [color, 3, 1]]) {
          const p = document.createElementNS(NS, 'path');
          p.setAttribute('d', d);
          p.setAttribute('fill', 'none');
          p.setAttribute('stroke', stroke);
          p.setAttribute('stroke-width', String(width));
          p.setAttribute('stroke-opacity', String(opacity));
          p.setAttribute('stroke-linecap', 'round');
          p.setAttribute('stroke-linejoin', 'round');
          group.appendChild(p);
        }
      }
      const tag = document.createElement('div');
      tag.dataset.aiTag = m.shape;
      tag.textContent = comment ? (m.label || '…') : String(n);
      if (!comment && m.label) {
        const caption = document.createElement('span');
        caption.dataset.caption = '';
        caption.textContent = ` · ${m.label}`;
        tag.appendChild(caption);
      }
      tag.style.cssText = `all:initial;position:absolute;left:${g.tag[0]}px;top:${g.tag[1]}px;transform:translate(${g.tagAlign === 'right' ? '-100%' : '0'},-50%);`
        + `width:max-content;max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;box-sizing:border-box;padding:${comment ? '4px 10px' : '2px 8px'};`
        + `border-radius:${comment ? '8px' : '999px'};background:${color};color:#ffffff;box-shadow:0 0 0 2px #ffffff,0 1px 4px rgba(0,0,0,.25);`
        + 'font:600 12px/1.5 system-ui,-apple-system,"Segoe UI","Hiragino Sans","Yu Gothic UI",sans-serif;pointer-events:none';
      tag.style.opacity = fade;
      root.appendChild(tag);
    });
    positionTags(body || de, root, new DOMRect(-scrollX, -scrollY, W, H), 1, unit.pad);
    pointAt(root, target);
    if (state.scroll && state.seq > scrolled && focus) {
      scrolled = state.seq;
      const inY = focus.y >= scrollY && focus.y + focus.h <= scrollY + innerHeight;
      const inX = focus.x >= scrollX && focus.x + Math.min(focus.w, innerWidth) <= scrollX + innerWidth;
      if (!inY || !inX) {
        const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
        scrollTo({ top: inY ? scrollY : Math.max(0, focus.y - innerHeight * 0.3), left: inX ? scrollX : Math.max(0, focus.x - unit.reach), behavior: reduce ? 'auto' : 'smooth' });
      }
    }
  };
  /** 指し手を、話している印の左の真ん中へ置く（前の所から滑らせる）。見えない所なら、新しく指したときに 1 度だけ送る */
  const pointAt = (root, area) => {
    cancelAnimationFrame(glide);
    if (!area) { ptrAt = null; return; }
    ptr = document.createElementNS(NS, 'svg');
    ptr.setAttribute('data-albireo-ptr', '');
    ptr.setAttribute('width', '22');
    ptr.setAttribute('height', '22');
    ptr.setAttribute('viewBox', '0 0 24 24');
    ptr.setAttribute('style', 'position:absolute;overflow:visible;pointer-events:none;transform:translate(-100%,-15%)');
    const arrow = document.createElementNS(NS, 'path');
    arrow.setAttribute('d', 'M5 3L19 11.5L12.2 13.4L9.2 20L5 3Z');
    arrow.setAttribute('fill', '#f2b45c');
    arrow.setAttribute('stroke', '#141824');
    arrow.setAttribute('stroke-width', '2');
    arrow.setAttribute('stroke-linejoin', 'round');
    ptr.appendChild(arrow);
    root.appendChild(ptr);
    const to = { x: Math.max(unit.head, area.x), y: area.y + Math.min(area.h, unit.reach) / 2 };
    const from = ptrAt && !reduce() ? { ...ptrAt } : to;
    const place = (p) => { ptrAt = p; ptr.style.left = `${p.x}px`; ptr.style.top = `${p.y}px`; };
    const t0 = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - t0) / GLIDE), e = 1 - Math.pow(1 - k, 3);
      place({ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e });
      if (k < 1) glide = requestAnimationFrame(step);
    };
    if (from === to) place(to); else glide = requestAnimationFrame(step);
    if (state.pointSeq > pointScrolled) {
      pointScrolled = state.pointSeq;
      const inY = area.y >= scrollY && area.y + Math.min(area.h, innerHeight) <= scrollY + innerHeight;
      if (!inY) scrollTo({ top: Math.max(0, area.y - innerHeight * 0.3), left: scrollX, behavior: reduce() ? 'auto' : 'smooth' });
    }
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(draw); };
  addEventListener('message', (event) => {
    if (event.source !== window.parent || event.origin !== appOrigin) return;
    const d = event.data;
    if (!d) return;
    if (d.type === 'albireo:ai-point') {
      // 印は替えず、指す番号だけを替える（古い知らせは捨てる）
      if (!state || (Number(d.pointSeq) || 0) <= (state.pointSeq || 0)) return;
      state = { ...state, activeIndex: d.activeIndex ?? null, pointSeq: Number(d.pointSeq) || 0 };
      schedule();
      return;
    }
    if (d.type !== 'albireo:ai-marks') return;
    state = { marks: Array.isArray(d.marks) ? d.marks : [], seq: Number(d.seq) || 0, scroll: !!d.scroll, focusIndex: Number(d.focusIndex) || 0,
      activeIndex: d.activeIndex ?? null, pointSeq: Number(d.pointSeq) || 0 };
    // 読み直した後の最初の描き込みでは、前に指した所へ送り直さない
    if (pointScrolled === 0) pointScrolled = state.pointSeq;
    schedule();
  });
  addEventListener('resize', schedule);
  addEventListener('load', schedule);
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(schedule);
    ro.observe(document.documentElement);
    if (document.body) ro.observe(document.body);
  }
  window.parent.postMessage({ type: 'albireo:ai-ready' }, appOrigin);
}
