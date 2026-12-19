// Albireo: Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0）の desktop/computer-overlay-view.cjs を写したもの（commit 8310b60）。
(function () {
  /** CSS の cubic-bezier と同じ曲線 */
  function bez(p1x, p1y, p2x, p2y) {
    const cx = 3 * p1x, bx = 3 * (p2x - p1x) - cx, ax = 1 - cx - bx, cy = 3 * p1y, by = 3 * (p2y - p1y) - cy, ay = 1 - cy - by;
    const sx = t => ((ax * t + bx) * t + cx) * t, sy = t => ((ay * t + by) * t + cy) * t, dx = t => (3 * ax * t + 2 * bx) * t + cx;
    return x => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let t = x;
      for (let i = 0; i < 8; i++) { const e = sx(t) - x, d = dx(t); if (Math.abs(e) < 1e-5 || Math.abs(d) < 1e-6) break; t -= e / d; }
      return sy(Math.min(1, Math.max(0, t)));
    };
  }
  const easeOrganic = bez(.65, 0, .25, 1);

  /** カーソルの移動時間: 280 + 0.35 × 距離(DIP) ms を 320〜900ms に丸める */
  const pathDuration = dist => Math.min(900, Math.max(320, 280 + dist * .35));

  /** 2 次ベジェの経路（距離の 15% だけ横へ膨らむ）の、進み具合 progress（0〜1。イージング前）での位置 */
  function pathPoint(x0, y0, x1, y1, progress) {
    const dx = x1 - x0, dy = y1 - y0, mx = x0 + dx / 2 - dy * .15, my = y0 + dy / 2 + dx * .15;
    const e = easeOrganic(progress), u = 1 - e;
    return { x: u * u * x0 + 2 * u * e * mx + e * e * x1, y: u * u * y0 + 2 * u * e * my + e * e * y1 };
  }

  const cur = document.getElementById('cur'), ring = document.getElementById('ring');
  const S = { rm: false, x: null, y: null, moveToken: 0, pressT: 0 };
  const reduceQuery = matchMedia('(prefers-reduced-motion: reduce)');

  const place = () => { cur.style.transform = `translate(${S.x}px,${S.y}px)`; };

  function moveCursor(x, y) {
    const token = ++S.moveToken;
    cur.classList.remove('out');
    if (S.x == null) { S.x = x; S.y = y; place(); requestAnimationFrame(() => { if (token === S.moveToken) cur.classList.add('in'); }); return; }
    cur.classList.add('in');
    const x0 = S.x, y0 = S.y, dur = S.rm ? 0 : pathDuration(Math.hypot(x - x0, y - y0));
    if (!dur) { S.x = x; S.y = y; place(); return; }
    const t0 = performance.now();
    const step = now => {
      if (token !== S.moveToken) return; // 新しい移動か、消えた
      const p = Math.min(1, (now - t0) / dur), pt = pathPoint(x0, y0, x, y, p);
      S.x = pt.x; S.y = pt.y; place();
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function click() {
    ring.classList.remove('go'); void ring.offsetWidth; if (!S.rm) ring.classList.add('go');
    clearTimeout(S.pressT); cur.classList.add('press');
    S.pressT = setTimeout(() => cur.classList.remove('press'), 90);
  }

  window.pleiadOverlay.onMessage(message => {
    if (message.op === 'show') {
      S.rm = message.rm ?? reduceQuery.matches;
    } else if (message.op === 'cursor') {
      moveCursor(message.x, message.y);
      if (message.pressed) click();
    } else if (message.op === 'hide') {
      S.moveToken++;
      S.x = null;
      cur.classList.remove('in');
      cur.classList.add('out');
    }
  });
})();
