// 書き込みの窓：人が画像に線・四角・コメントを書いて、Albireo に渡す。
// 印は画像の座標（1280×1040）で持つ。見た目の倍率が変わっても、線の太さは変えない（non-scaling-stroke）。
(() => {
  const A = window.Albireo, { ui } = A;
  const t = (k) => A.i18n.t(k);
  const CW = (A.cw = A.cw || {});
  // Albireo：画像の大きさは窓ごとに渡す（size）。無ければモックの LP の大きさ
  const ICON = { rect: "rect", pen: "pencil", cmt: "comment", select: "cursor", hand: "hand" };
  const wait = (name = "--dur-beat", k = 1) => new Promise((r) => setTimeout(r, ui.sec(name) * 1000 * k));

  CW.annot = (win, { onSend, onBeforeSend, size } = {}) => {
    const IW = size?.w || 1280, IH = size?.h || 1040;
    const $ = (s) => win.querySelector(s);
    const cv = $(".canvas"), layer = $(".layer"), ov = $(".ov"), gMk = $("[data-mk]"), gSel = $("[data-sel]"), pins = $(".pins");
    // Albireo：本物の画像は大きさが窓ごとに違う（画像の層と印の座標をその px にする）
    if (size?.w) { layer.style.width = IW + "px"; layer.style.height = IH + "px"; ov.setAttribute("viewBox", `0 0 ${IW} ${IH}`); }
    const list = $(".list"), lol = $(".list ol"), seg = $(".tools-seg"), one = $(".one");
    const cnt = $(".cnt"), eye = $(".eye"), zm = $(".zm"), note = $(".foot .ui-field"), send = $('[data-act="send"]'), nEl = $(".foot .n");
    const S = { marks: [], tool: "select", sel: null, v: { x: 0, y: 0, k: .4 }, fitK: .4, seq: 0, off: false, drag: null, draft: null, va: null, edit: null };

    // ---------- 見た目（位置と倍率） ----------
    function render() {
      const { x, y, k } = S.v;
      layer.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
      zm.textContent = Math.round(k * 100) + "%";
      placePins();
    }
    function fitView() {
      const pad = ui.num("--sp-4"), W = cv.clientWidth, H = cv.clientHeight;
      const k = Math.max(.05, Math.min((W - pad * 2) / IW, (H - pad * 2) / IH));
      S.fitK = k;
      return { k, x: (W - IW * k) / 2, y: (H - IH * k) / 2 };
    }
    function setView(nv, instant) {
      S.va?.stop?.();
      if (instant || ui.reduce) { S.v = nv; render(); return Promise.resolve(); }
      const from = { ...S.v }, st = { p: 0 };
      S.va = ui.animate(st, { p: 1 }, { ...ui.spring("morph"), onUpdate: () => {
        const p = st.p; S.v = { x: ui.lerp(from.x, nv.x, p), y: ui.lerp(from.y, nv.y, p), k: ui.lerp(from.k, nv.k, p) }; render();
      } });
      return S.va;
    }
    const fit = (instant) => setView(fitView(), instant);
    function zoomAt(k2, cx = cv.clientWidth / 2, cy = cv.clientHeight / 2) {
      k2 = Math.min(4, Math.max(S.fitK * .5, k2));
      const { x, y, k } = S.v, ix = (cx - x) / k, iy = (cy - y) / k;
      return setView({ k: k2, x: cx - ix * k2, y: cy - iy * k2 });
    }
    new ResizeObserver(() => { if (cv.clientWidth) fit(true); }).observe(cv);

    // 画面の点 → 窓の中の点・画像の点
    function pt(e) {
      const r = cv.getBoundingClientRect(), s = r.width / cv.offsetWidth || 1;
      const cx = (e.clientX - r.left) / s, cy = (e.clientY - r.top) / s;
      return { cx, cy, ix: (cx - S.v.x) / S.v.k, iy: (cy - S.v.y) / S.v.k };
    }
    const toCv = (ix, iy) => ({ x: S.v.x + ix * S.v.k, y: S.v.y + iy * S.v.k });

    // ---------- 印 ----------
    const box = (m) => {
      if (m.type === "pen") {
        const xs = m.pts.map((p) => p[0]), ys = m.pts.map((p) => p[1]);
        return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
      }
      if (m.type === "cmt" && !m.w) return { x: m.px - 12, y: m.py - 12, w: 24, h: 24 };
      return { x: m.x, y: m.y, w: m.w, h: m.h };
    };
    function shape(m, cls = "mk") {
      if (m.type === "pen") return `<polyline class="${cls}" points="${m.pts.map((p) => p.join(",")).join(" ")}"/>`;
      if (m.w) return `<rect class="${cls}" x="${m.x}" y="${m.y}" width="${m.w}" height="${m.h}" rx="6"/>`;
      return "";
    }
    function draw() {
      gMk.innerHTML = S.marks.map((m) => shape(m)).join("") + (S.draft ? shape(S.draft, "mk is-draft") : "");
      const m = S.marks.find((x) => x.id === S.sel);
      if (m && m.type !== "cmt") {
        const b = box(m), p = 10 / S.v.k;
        gSel.innerHTML = `<rect class="sel" x="${b.x - p}" y="${b.y - p}" width="${b.w + p * 2}" height="${b.h + p * 2}" rx="4"/>`;
      } else gSel.innerHTML = "";
      drawPins(); sync();
    }
    function renumber() { let n = 0; S.marks.forEach((m) => { if (m.type === "cmt") m.no = ++n; }); }
    function add(m) { m.id = ++S.seq; S.marks.push(m); renumber(); draw(); return m; }
    function remove(id) {
      const i = S.marks.findIndex((m) => m.id === id); if (i < 0) return;
      S.marks.splice(i, 1); if (S.sel === id) S.sel = null; if (S.edit === id) S.edit = null;
      renumber(); draw();
    }
    function select(id) { S.sel = id; draw(); }
    function hit(ix, iy) {
      const tol = 8 / S.v.k;
      for (let i = S.marks.length - 1; i >= 0; i--) {
        const m = S.marks[i];
        if (m.type === "pen") { if (m.pts.some(([x, y]) => Math.hypot(x - ix, y - iy) < tol * 1.5)) return m; continue; }
        if (m.type === "cmt" && !m.w) continue;
        if (ix > m.x - tol && ix < m.x + m.w + tol && iy > m.y - tol && iy < m.y + m.h + tol) return m;
      }
      return null;
    }

    // ---------- コメントの札（画像の外の層。倍率で大きさを変えない） ----------
    function drawPins() {
      const cm = S.marks.filter((m) => m.type === "cmt");
      pins.innerHTML = cm.map((m) => `<div class="pin" data-id="${m.id}"><button class="no" type="button" aria-label="${t("cw.mark.cmt")} ${m.no}">${m.no}</button>`
        + (S.edit === m.id ? `<input class="ui-field" type="text" data-i18n-ph="cw.cmt.ph">` : `<span class="txt"></span>`) + "</div>").join("");
      cm.forEach((m) => {
        const el = pins.querySelector(`[data-id="${m.id}"]`), tx = el.querySelector(".txt"), f = el.querySelector("input");
        if (tx) tx.textContent = m.text || "";
        if (f) { f.value = m.text || ""; wireField(m, f); }
        const no = el.querySelector(".no"); ui.bind(no);
        no.addEventListener("click", () => openEdit(m.id));
      });
      A.i18n.apply(pins); ui.mount(pins);
      placePins();
    }
    // Albireo：コメントの欄は、印を付けた所を隠さない。範囲なら右 → 下 → 上 → 左の順に空いている所、点なら札の下に出す
    function placePins() {
      const W = pins.clientWidth, H = pins.clientHeight, g = ui.num("--sp-1"), pr = ui.num("--sz-cw-pin");
      pins.querySelectorAll(".pin").forEach((el) => {
        const m = S.marks.find((x) => x.id === +el.dataset.id); if (!m) return;
        const ew = el.offsetWidth, eh = el.offsetHeight;
        let x, y, flip = false;
        if (m.w) {
          const a = toCv(m.x, m.y), b = toCv(m.x + m.w, m.y + m.h);
          if (b.x + g + ew <= W) { x = b.x + g; y = Math.max(0, a.y); }
          else if (b.y + g + eh <= H) { x = Math.max(0, Math.min(a.x, W - ew)); y = b.y + g; }
          else if (a.y - g - eh >= 0) { x = Math.max(0, Math.min(a.x, W - ew)); y = a.y - g - eh; }
          else { x = a.x - g - ew; y = Math.max(0, a.y); flip = true; }
          el.classList.remove("is-pt");
        } else {
          const p = toCv(m.px, m.py);
          el.classList.add("is-pt");
          x = p.x - pr / 2; y = p.y - pr / 2;
          if (x + ew > W) { x = p.x + pr / 2 - ew; flip = true; }
        }
        el.style.transform = `translate(${x}px, ${y}px)`;
        el.classList.toggle("is-flip", flip);
      });
    }
    function wireField(m, f) {
      f.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); commitText(m, f.value); }
        if (e.key === "Escape") { e.preventDefault(); commitText(m, f.value); }
      });
      f.addEventListener("blur", () => { if (S.edit === m.id) commitText(m, f.value); });
    }
    function commitText(m, v) {
      S.edit = null; m.text = v.trim();
      if (!m.text) remove(m.id); else draw();
      cv.focus({ preventScroll: true });
    }
    function openEdit(id) {
      S.edit = id; draw();
      const f = pins.querySelector(`[data-id="${id}"] input`); f?.focus({ preventScroll: true });
      return f;
    }

    // ---------- 一覧・数・送る ----------
    function sync() {
      const all = S.marks.length, nc = S.marks.filter((m) => m.type === "cmt").length;
      cnt.querySelector(".n").textContent = nc; cnt.classList.toggle("is-zero", nc === 0);
      eye.setAttribute("aria-disabled", String(all === 0));
      send.setAttribute("aria-disabled", String(all === 0));
      nEl.textContent = all === 0 ? "" : nc === 0 ? t("cw.count.0") : nc === 1 ? t("cw.count.1") : t("cw.count").replace("{n}", nc);
      if (!list.hidden) drawList();
    }
    function drawList() {
      if (!S.marks.length) { lol.innerHTML = `<li class="empty" tabindex="-1">${ui.icon("comment")}<span data-i18n="cw.list.empty"></span></li>`; A.i18n.apply(lol); return; }
      lol.innerHTML = S.marks.map((m) => `<li tabindex="0" data-id="${m.id}" class="${m.id === S.sel ? "is-on" : ""}">`
        + `<span class="no">${m.type === "cmt" ? m.no : ui.icon(ICON[m.type], "sm")}</span>`
        + `<span class="tx${m.type === "cmt" && m.text ? "" : " is-muted"}"></span>`
        + CW.btn("del", "close", "cw.t.del") + "</li>").join("");
      lol.querySelectorAll("li[data-id]").forEach((li) => {
        const m = S.marks.find((x) => x.id === +li.dataset.id);
        li.querySelector(".tx").textContent = m.type === "cmt" ? (m.text || t("cw.mark.cmt")) : t("cw.mark." + m.type);
        li.addEventListener("click", (e) => { if (!e.target.closest(".ui-btn")) select(m.id); });
        li.addEventListener("keydown", (e) => { if (e.key === "Enter") select(m.id); if (e.key === "Delete") remove(m.id); });
        li.querySelector('[data-act="del"]').addEventListener("click", () => remove(m.id));
        bindRow(li);
      });
      ui.mount(lol);
    }
    function bindRow(li) {
      li.addEventListener("pointerenter", () => ui.fade(li, { "--h": 1 }, "--dur-fast"));
      li.addEventListener("pointerleave", () => ui.fade(li, { "--h": 0 }, "--dur-fast"));
      li.addEventListener("focus", () => { if (li.matches(":focus-visible")) ui.fade(li, { "--f": 1 }, "--dur-fast"); });
      li.addEventListener("blur", () => ui.fade(li, { "--f": 0 }, "--dur-fast"));
    }
    async function setList(open) {
      cnt.setAttribute("aria-pressed", String(open));
      if (open) { drawList(); await ui.show(list, { y: 0, scale: .97 }); } else if (!list.hidden) await ui.hide(list, { y: 0, scale: .97 });
    }
    function setOff(off) {
      S.off = off; ov.classList.toggle("is-off", off); pins.classList.toggle("is-off", off);
      eye.dataset.i18nLabel = off ? "cw.t.eye.on" : "cw.t.eye"; A.i18n.apply(eye.parentElement);
      ui.swapIcon(eye, off ? "eye-off" : "eye");
    }
    async function doSend() {
      if (!S.marks.length) return null;
      const cm = S.marks.filter((m) => m.type === "cmt");
      const out = { count: S.marks.length, comments: cm.length, texts: cm.map((m) => m.text), note: note.value, marks: S.marks.map((m) => ({ ...m, pts: m.pts && m.pts.map((p) => [...p]) })), size: { w: IW, h: IH } };
      ui.sfx("send"); ui.bulge(send, 1.12);
      // Albireo：印が見えているうちに、画像と印を撮って渡す
      if (onBeforeSend) { S.sel = null; S.edit = null; draw(); await fit(true); await onBeforeSend(out); }
      // 人の印だけを消す。.ov には AI の線（[data-am]）も載るので、層ごと薄めない。
      // 戻すのも motion で置き直す（style を空にするだけだと、終わりの 0 が後から書き戻されて AI の線ごと見えなくなっていた）
      const human = [gMk, gSel, pins];
      await Promise.all(human.map((el) => ui.fade(el, { opacity: 0 }, "--dur-base")));
      S.marks = []; S.sel = null; S.edit = null; note.value = ""; draw();
      human.forEach((el) => ui.animate(el, { opacity: 1 }, { duration: 0 }));
      onSend?.(out);
      return out;
    }

    // ---------- 道具 ----------
    const segApi = ui.segmented(seg, (v) => setTool(v, true));
    function setTool(v, fromSeg) {
      S.tool = v; cv.dataset.tool = v;
      if (!fromSeg) segApi.pick(v, true);
      one.dataset.icon = ICON[v]; one.dataset.i18nLabel = "cw.t." + v; one.__albIcon = null; ui.mount(one.parentElement);
      if (v !== "select") select(null);
    }

    // ---------- 描く（人の手でも、台本でも同じ道を通る） ----------
    function beginDraft(tool, ix, iy) {
      S.draft = { type: tool, x: ix, y: iy, w: 0, h: 0, sx: ix, sy: iy, pts: [[Math.round(ix), Math.round(iy)]] };
      draw();
    }
    function updateDraft(ix, iy) {
      const d = S.draft; if (!d) return;
      if (d.type === "pen") {
        const [lx, ly] = d.pts[d.pts.length - 1];
        if (Math.hypot(ix - lx, iy - ly) > 3 / S.v.k) d.pts.push([Math.round(ix), Math.round(iy)]);
      } else { d.x = Math.min(d.sx, ix); d.y = Math.min(d.sy, iy); d.w = Math.abs(ix - d.sx); d.h = Math.abs(iy - d.sy); }
      draw();
    }
    function commitDraft() {
      const d = S.draft; S.draft = null; if (!d) return null;
      const small = 8 / S.v.k;
      if (d.type === "pen") { if (d.pts.length < 2) { draw(); return null; } return add({ type: "pen", pts: d.pts }); }
      if (d.type === "rect") { if (d.w < small || d.h < small) { draw(); return null; } return add({ type: "rect", x: d.x, y: d.y, w: d.w, h: d.h }); }
      // コメント：押しただけなら点、引いたら範囲（札は右上の角）
      const m = d.w < small || d.h < small ? { type: "cmt", px: d.sx, py: d.sy, w: 0 } : { type: "cmt", x: d.x, y: d.y, w: d.w, h: d.h, px: d.x + d.w, py: d.y };
      m.text = ""; S.edit = S.seq + 1; add(m);
      pins.querySelector(`[data-id="${m.id}"] input`)?.focus({ preventScroll: true });
      return m;
    }

    cv.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest(".pin, .list")) return;
      cv.focus({ preventScroll: true });
      const p = pt(e); cv.setPointerCapture(e.pointerId);
      if (S.tool === "hand" || e.button === 1) { S.drag = { mode: "pan", sx: p.cx, sy: p.cy, v: { ...S.v } }; cv.classList.add("is-drag"); return; }
      if (S.tool === "select") {
        const m = hit(p.ix, p.iy); select(m ? m.id : null);
        if (m) S.drag = { mode: "move", m, lx: p.ix, ly: p.iy };
        return;
      }
      S.drag = { mode: "draft" }; beginDraft(S.tool, p.ix, p.iy);
    });
    cv.addEventListener("pointermove", (e) => {
      const d = S.drag; if (!d) return;
      const p = pt(e);
      if (d.mode === "pan") { S.va?.stop?.(); S.v = { ...d.v, x: d.v.x + p.cx - d.sx, y: d.v.y + p.cy - d.sy }; render(); }
      if (d.mode === "move") {
        const dx = p.ix - d.lx, dy = p.iy - d.ly; d.lx = p.ix; d.ly = p.iy;
        const m = d.m;
        if (m.type === "pen") m.pts = m.pts.map(([x, y]) => [x + dx, y + dy]); else { m.x += dx; m.y += dy; }
        if (m.type === "cmt") { m.px += dx; m.py += dy; }
        draw();
      }
      if (d.mode === "draft") updateDraft(p.ix, p.iy);
    });
    const up = () => { const d = S.drag; S.drag = null; cv.classList.remove("is-drag"); if (d?.mode === "draft") commitDraft(); };
    cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
    cv.addEventListener("wheel", (e) => {
      e.preventDefault(); const p = pt(e);
      if (e.ctrlKey || e.metaKey) { S.va?.stop?.(); const k2 = Math.min(4, Math.max(S.fitK * .5, S.v.k * Math.exp(-e.deltaY / 300))); const ix = p.ix, iy = p.iy; S.v = { k: k2, x: p.cx - ix * k2, y: p.cy - iy * k2 }; render(); }
      else { S.va?.stop?.(); S.v = { ...S.v, x: S.v.x - e.deltaX, y: S.v.y - e.deltaY }; render(); }
    }, { passive: false });

    win.addEventListener("keydown", (e) => {
      if (e.target.matches("input") || win.classList.contains("is-src")) return;
      const key = e.key.toLowerCase(), map = { v: "select", h: "hand", p: "pen", r: "rect", c: "cmt" };
      if (map[key] && !e.ctrlKey && !e.metaKey) { setTool(map[key]); e.preventDefault(); }
      if ((e.key === "Delete" || e.key === "Backspace") && S.sel) { remove(S.sel); e.preventDefault(); }
      // Esc は書き込みの途中のものが先（選択を外す）。何も無ければ窓の Esc（閉じる）へ回す
      if (e.key === "Escape" && S.sel) { select(null); e.preventDefault(); e.stopPropagation(); }
      else if (e.key === "Escape" && !list.hidden) { setList(false); e.preventDefault(); e.stopPropagation(); }
    });

    // ---------- 見出しのボタン ----------
    one.addEventListener("click", () => { const ks = CW.TOOLS.map((x) => x[0]); setTool(ks[(ks.indexOf(S.tool) + 1) % ks.length]); });
    cnt.addEventListener("click", () => setList(list.hidden));
    $('[data-act="list-x"]').addEventListener("click", () => setList(false));
    eye.addEventListener("click", () => { if (eye.getAttribute("aria-disabled") !== "true") setOff(!S.off); });
    zm.addEventListener("click", () => (Math.abs(S.v.k - S.fitK) < .005 ? zoomAt(1) : fit()));
    $(".zi").addEventListener("click", () => zoomAt(S.v.k * 1.25));
    $(".zx").addEventListener("click", () => zoomAt(S.v.k / 1.25));
    send.addEventListener("click", () => { if (send.getAttribute("aria-disabled") !== "true") doSend(); });
    note.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing && S.marks.length) { e.preventDefault(); doSend(); } });
    addEventListener("albireo:lang", () => { drawPins(); sync(); });

    // ---------- 台本から使う ----------
    const api = {
      state: S, fit, setTool, beginDraft, updateDraft, commitDraft, select, remove, setList, setOff, count: () => S.marks.length,
      send: doSend,
      /** 画像の点 → 机の点 */
      imgToDesk(ix, iy, desk) { const r = ui.rel(cv, desk), p = toCv(ix, iy); return { x: r.x + p.x, y: r.y + p.y }; },
      /** 画像の中の要素 → 画像の座標の箱 */
      elRect(el) { return ui.rel(el, layer); },
      /** 開いている札の欄に、人が打つように書いて決める */
      async typeInto(m, text, alive = () => true) {
        const f = pins.querySelector(`[data-id="${m.id}"] input`); if (!f) return;
        for (const ch of text) { if (!alive()) return; f.value += ch; await wait("--dur-fast", .45 + Math.random() * .3); }
        await wait("--dur-beat", .3); commitText(m, f.value);
      },
      reset() {
        S.va?.stop?.(); S.marks = []; S.sel = null; S.edit = null; S.draft = null; S.drag = null; note.value = "";
        if (S.off) setOff(false); if (!list.hidden) { list.hidden = true; cnt.setAttribute("aria-pressed", "false"); }
        setTool("select"); draw(); fit(true);
      },
    };
    setTool("select"); draw();
    return api;
  };
})();
