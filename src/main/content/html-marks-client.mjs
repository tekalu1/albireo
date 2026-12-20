// HTML のタブ（Pleiad の HtmlFrame の iframe。HTML_ORIGIN の別の origin）の中に AI の印を描く小さな受け手。持ち主：単位 E。
// html-marks.ts が、この関数を文字（toString）のまま HTML の末尾に入れて配る。外の名前（import・ほかの関数・定数）を中で使わないこと
// （形を決める markGeometry と、置き場所を探す findAnchor と、8 色の表は引数で受ける）。
// 印は文書の座標で文書の中に置く（document.documentElement の子）。HTML の中をスクロールしても、印は文書と一緒に動いてずれない。
// 人の書き込み（Pleiad の ink・comments）とは別の層で、押せない（pointer-events: none）。

/**
 * @param {string} appOrigin ページ（親）の origin。これ以外からの知らせは受けない
 * @param {Function} geometry @shared/content-marks の markGeometry
 * @param {Function} findAnchor @shared/content-anchor.mjs の findAnchor
 * @param {Record<string, string>} hex 8 色の表（marks.ts の MARK_HEX）
 */
export function htmlMarksClient(appOrigin, geometry, findAnchor, hex) {
  if (window.parent === window) return;
  const NS = 'http://www.w3.org/2000/svg';
  const unit = { pad: 4, head: 12, reach: 48 };
  let state = null;
  let scrolled = 0;
  let frame = 0;
  let layer = null;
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
    if (!state.marks.length) return;
    const de = document.documentElement, body = document.body;
    const W = Math.max(de.scrollWidth, body ? body.scrollWidth : 0, innerWidth);
    const H = Math.max(de.scrollHeight, body ? body.scrollHeight : 0, innerHeight);
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('style', 'position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible;pointer-events:none');
    root.appendChild(svg);
    let n = 0;
    let focus = null;
    state.marks.forEach((m, i) => {
      const anchored = m.line !== undefined || !!m.selector || !!m.targetText;
      const r = anchored ? findAnchor(body || de, m, root) : null;
      if (anchored && !r) return;
      const anchor = r ? { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height } : null;
      const g = geometry(m, anchor, { w: W, h: H }, unit);
      const color = hex[m.color] || hex.red;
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
          svg.appendChild(p);
        }
      }
      const comment = m.shape === 'comment';
      if (!comment) n++;
      const text = comment ? (m.label || '…') : m.label ? `${n}  ${m.label}` : String(n);
      const tag = document.createElement('div');
      tag.textContent = text;
      tag.style.cssText = `all:initial;position:absolute;left:${g.tag[0]}px;top:${g.tag[1]}px;transform:translate(${g.tagAlign === 'right' ? '-100%' : '0'},-50%);`
        + `max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;box-sizing:border-box;padding:${comment ? '4px 10px' : '2px 8px'};`
        + `border-radius:${comment ? '8px' : '999px'};background:${color};color:#ffffff;box-shadow:0 0 0 2px #ffffff,0 1px 4px rgba(0,0,0,.25);`
        + 'font:600 12px/1.5 system-ui,-apple-system,"Segoe UI","Hiragino Sans","Yu Gothic UI",sans-serif;pointer-events:none';
      root.appendChild(tag);
      if (i === state.focusIndex) focus = g.area;
    });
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
  const schedule = () => { if (!frame) frame = requestAnimationFrame(draw); };
  addEventListener('message', (event) => {
    if (event.source !== window.parent || event.origin !== appOrigin) return;
    const d = event.data;
    if (!d || d.type !== 'albireo:ai-marks') return;
    state = { marks: Array.isArray(d.marks) ? d.marks : [], seq: Number(d.seq) || 0, scroll: !!d.scroll, focusIndex: Number(d.focusIndex) || 0 };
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
