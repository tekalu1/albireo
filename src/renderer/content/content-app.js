// コンテンツの窓の画面。持ち主：単位 E。
// モック（mockups/content/content.js）の動きを、本物の道具（content_open・content_close・content_draw）の合図で動かす。
// - 窓は星から出て、星へ戻る。複数並ぶ（置き場所は layout.ts）
// - AI が閉じるときは、AI のカーソルが ✕ を押してから星へ戻す。人が固定した窓は閉じず、ピンを指す
// - 人は画像に線とコメントを書いて AI に渡せる（content:sendAnnotation）
// - Esc は窓に焦点があるときだけ：書き込みの途中（コメント・選択）→ ⋮ の一覧 → いちばん上の固定していない窓を閉じる。
//   Esc 1 つでどこでも止める形にはしない（止めるのは A の星）
// ?shot=1 のときは、モックと同じ机（1280×800）に置いて撮る（人の手は rcur で動かす）。
import { liveSettings } from "../foundation/live-settings";

(() => {
  const A = window.Albireo, { ui } = A, CW = A.cw;
  const bridge = window.albireo;
  const t = (k) => A.i18n.t(k);
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const wait = (name = "--dur-beat", k = 1) => new Promise((r) => setTimeout(r, ui.sec(name) * 1000 * k));
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const inv = (ch, req) => (bridge ? bridge.invoke(ch, req) : Promise.resolve(null));
  const SHOT = ui.params.get("shot") === "1";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const clamp01 = (v) => Math.max(0, Math.min(1, v));

  document.body.classList.add(SHOT ? "is-shot" : "is-live");
  CW.icons();

  // ---------- 画面の骨組み ----------
  const root = document.getElementById("root") || document.body;
  const LAYERS = `<div class="wins b-wins" id="wins"></div>`
    + `<div class="b-ophl" id="hl"></div><div class="b-ghost" id="gh"></div>`;
  if (SHOT) {
    root.innerHTML = `<div class="vp" id="vp"><div class="desk" id="desk">`
      + `<section class="app pdoc" aria-hidden="true"><header><span data-icon="doc"></span><span class="ttl" data-i18n="cw.pd.ttl"></span><span class="wc"><span data-icon="min"></span><span data-icon="max"></span><span data-icon="close"></span></span></header>`
      + `<div class="page"><h1 data-i18n="cw.pd.h"></h1><p data-i18n="cw.pd.p1"></p><p class="typing"><span id="typed"></span><span class="caret" id="caret"></span></p></div></section>`
      + `<nav class="taskbar" aria-hidden="true"><span class="ui-btn is-open" data-icon="doc"></span><span class="ui-btn" data-icon="globe"></span><span class="ui-btn" data-icon="app"></span><span class="clock">10:24</span></nav>`
      + LAYERS
      + `<div class="res res-a"><div class="bubble" id="bubble" hidden><span class="b-where" data-where hidden><span data-icon="window"></span><span data-i18n="cw.where"></span></span><p class="b-caption" data-cap aria-hidden="true"></p></div>`
      + `<button class="b-orb" id="orb" type="button" data-press data-press-scale="--press-orb" data-i18n-label="orb.open"><canvas data-cv></canvas></button></div>`
      + `<div class="rcur" id="rcur" aria-hidden="true"><svg viewBox="0 0 22 22"><path d="M3 2.2l14.6 7.4-6.3 2.1-2.2 6.4z"/></svg></div>`
      + `</div></div>`;
  } else {
    root.innerHTML = `<div class="desk" id="desk">${LAYERS}<div class="cw-orb" id="orb" aria-hidden="true"></div></div>`;
  }
  const desk = $("#desk"), wins = $("#wins"), orb = $("#orb"), hl = $("#hl"), gh = $("#gh"), rcur = $("#rcur");
  gh.innerHTML = `${ui.ghostSVG()}<span class="tag"><span data-icon="sparkle"></span><span data-i18n="tag.ai"></span></span>`;
  ui.mount(document);

  // 撮る机：キャラ・人の文書・吹き出し
  let ch = null;
  if (SHOT) {
    ch = A.createCharacter($("[data-cv]"), { state: "on", pointerTarget: $(".res-a") });
    const full = [...t("cw.pd.type")];
    $("#typed").textContent = full.slice(0, Math.round(full.length * .6)).join("");
  }
  const setMode = (m) => ch?.setState(m);
  function say(text) {
    if (!SHOT) return;
    const bubble = $("#bubble"), c = $("[data-cap]");
    c.style.opacity = "";
    ui.caption(c, text, { who: "ai" }).all();
    if (bubble.hidden) ui.show(bubble, { y: ui.num("--sz-rise") });
  }
  /** 吹き出しの「説明の窓」の札（Albireo が窓で作業している間だけ） */
  function setWhere(on) {
    if (!SHOT) return;
    const w = $("[data-where]"), bubble = $("#bubble");
    if (on && w.hidden) { ui.show(w); if (bubble.hidden) ui.show(bubble, { y: ui.num("--sz-rise") }); }
    else if (!on && !w.hidden) ui.hide(w);
  }

  // ---------- 星の場所 ----------
  let orbRect = { x: 0, y: 0, width: 0, height: 0 };
  function placeOrb(r) {
    if (SHOT || !r) return;
    orbRect = r;
    Object.assign(orb.style, { left: r.x + "px", top: r.y + "px", width: r.width + "px", height: r.height + "px" });
  }
  function area() {
    if (SHOT) {
      const o = ui.rel(orb, desk);
      return { w: desk.offsetWidth, h: desk.offsetHeight - ui.num("--sz-taskbar"), orb: { x: o.x, y: o.y, width: o.w, height: o.h } };
    }
    return { w: innerWidth, h: innerHeight, orb: orbRect };
  }

  // ---------- 窓の控え ----------
  /** id → { spec, el, pinned, max, order, an, closing } */
  const W = new Map();
  let orderSeq = 0;

  function relayout() {
    const live = [...W.values()].filter((w) => !w.closing);
    const slots = CW.layout(live.map((w) => ({ id: w.spec.id, kind: w.spec.kind, pinned: w.pinned, max: w.max, order: w.order })), area());
    for (const [id, s] of slots) {
      const w = W.get(id); if (!w) continue;
      const el = w.el;
      el.style.zIndex = String(s.z);
      el.classList.toggle("is-half", !!s.half);
      const to = { left: s.x, top: s.y, width: s.w, height: s.h };
      const cur = { left: parseFloat(el.style.left), top: parseFloat(el.style.top), width: parseFloat(el.style.width), height: parseFloat(el.style.height) };
      if (Object.keys(to).every((k) => Math.abs(cur[k] - to[k]) < .5)) continue;
      if (el.hidden || ui.reduce || Number.isNaN(cur.left)) {
        Object.assign(el.style, { left: s.x + "px", top: s.y + "px", width: s.w + "px", height: s.h + "px" });
      } else ui.move(el, to, "morph");
    }
  }
  addEventListener("resize", () => relayout());
  /** 星から出る縮みの間に組まれた SVG の文字は、その倍率のまま巨大に残る（Chromium）。出終わったら組み直させる */
  function refont(el) {
    for (const s of el.querySelectorAll(".body svg")) { s.style.display = "none"; s.getBoundingClientRect(); s.style.display = ""; }
  }

  // ---------- AI の作業の列（1 つずつ。AI のカーソルは 1 つ） ----------
  const Q = { p: Promise.resolve(), n: 0 };
  function enqueue(fn) {
    Q.n++;
    Q.p = Q.p.then(async () => { setMode("operating"); setWhere(true); await fn(); })
      .catch((e) => console.error("content:", e))
      .finally(() => { if (--Q.n === 0) { aiOff(); setMode("on"); setWhere(false); } });
    return Q.p;
  }
  async function idle() { while (Q.n) await Q.p; }

  // 画面写しで、動きの途中で止めて撮る所（hold=名前）
  // hold=旗 で止める所を決め、go=旗 で放す。止める所に来たら reached が解ける
  const H = { hold: new Map(), reached: new Map() };
  function reached(flag) {
    let r = H.reached.get(flag);
    if (!r) { let res; const p = new Promise((x) => { res = x; }); r = { p, res }; H.reached.set(flag, r); }
    return r;
  }
  function hold(flag) { let go; const gate = new Promise((r) => { go = r; }); H.hold.set(flag, { gate, go }); H.reached.delete(flag); }
  function release(flag) { H.hold.get(flag)?.go(); H.hold.delete(flag); }
  async function mark(flag) {
    reached(flag).res();
    const h = H.hold.get(flag);
    if (h) await h.gate;
  }
  function releaseAll() { [...H.hold.keys()].forEach(release); }

  // ---------- AI のカーソル ----------
  const box = (el, pad = ui.num("--sp-1")) => { const r = ui.rel(el, desk); return { x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 }; };
  /** 画面の右・下の端では、名札を内側へ返す */
  function flipTag(x, y) {
    const tag = $(".tag", gh), c = ui.num("--sz-cursor"), m = ui.num("--sp-2");
    const DW = desk.offsetWidth, DH = SHOT ? desk.offsetHeight - ui.num("--sz-taskbar") : desk.offsetHeight;
    gh.classList.toggle("is-flip-x", x + c * .72 + tag.offsetWidth + m > DW);
    gh.classList.toggle("is-flip-y", y + c * .78 + tag.offsetHeight + m > DH);
  }
  async function aiGo(x, y) {
    flipTag(x, y);
    if (getComputedStyle(gh).opacity === "0") {
      const h = ui.rel(orb, desk);
      ui.animate(gh, { x: h.x + h.w / 2, y: h.y + h.h / 2 }, { duration: 0 });
      ui.fade(gh, { opacity: 1 }, "--dur-base");
    }
    await ui.move(gh, { x, y }, "glide");
  }
  async function aiClick(el) {
    const b = box(el); ui.spot(hl, b);
    await aiGo(b.x + b.w * .6, b.y + b.h * .55);
    await wait("--dur-beat", .25); await ui.ghostClick(gh);
  }
  function aiOff() { ui.unspot(hl); ui.fade(gh, { opacity: 0 }, "--dur-base"); }

  // ---------- 中身を組み立てる ----------
  const sizeOf = (src) => new Promise((r) => { const im = new Image(); im.onload = () => r({ w: im.naturalWidth, h: im.naturalHeight }); im.onerror = () => r({ w: 0, h: 0 }); im.src = src; });
  async function imageSize(img) {
    if (img.w && img.h) return { w: img.w, h: img.h };
    const s = await sizeOf(img.src);
    return { w: s.w || 1280, h: s.h || 800 };
  }
  // ファイル名は、見出しの幅を使い切ってから真ん中を省く（拡張子は残す）。全部の名前はホバーで出す
  const nameHtml = (s) => {
    const m = /^(.+?)(\.[A-Za-z0-9]{1,6})$/.exec(String(s ?? ""));
    return m ? `<span class="stem">${esc(m[1])}</span><span class="ext">${esc(m[2])}</span>` : `<span class="stem">${esc(s)}</span>`;
  };
  const tipName = (el, label) => { el.setAttribute("aria-label", label); el.setAttribute("data-tip", ""); el.dataset.tipSide = "bottom"; };
  const ttlSpan = (s) => `<span class="ttl" aria-label="${esc(s)}" data-tip data-tip-side="bottom"><span class="nm">${nameHtml(s)}</span></span>`;

  /** 印（画像の px か割合）→ 画像の px */
  function norm(m, IW, IH) {
    const X = (v) => (v == null ? undefined : Math.abs(v) <= 1 ? v * IW : v);
    const Y = (v) => (v == null ? undefined : Math.abs(v) <= 1 ? v * IH : v);
    return { ...m, x: X(m.x) ?? 0, y: Y(m.y) ?? 0, w: X(m.w), h: Y(m.h), x2: X(m.x2), y2: Y(m.y2) };
  }
  /** 印の線（d）と、番号の札の場所 */
  function geomOf(m, s) {
    const { x, y } = m, w = m.w ?? 0, h = m.h ?? 0;
    const pad = 10 * s;
    if (m.shape === "circle") {
      const rx = Math.max(w / 2, 8 * s), ry = Math.max(h / 2, 8 * s), cx = x + w / 2, cy = y + h / 2;
      return { d: `M${cx - rx} ${cy} A${rx} ${ry} 0 1 0 ${cx + rx} ${cy} A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}`, b: [cx + rx * .72 + pad * .4, cy - ry * .72 - pad * .4] };
    }
    if (m.shape === "rect") return { d: `M${x} ${y} H${x + w} V${y + h} H${x} Z`, b: [x + w, y] };
    if (m.shape === "underline") { const yy = y + h; return { d: `M${x} ${yy} H${x + w}`, b: [x + w + pad * 1.2, yy] }; }
    const x2 = m.x2 ?? x + w, y2 = m.y2 ?? y + h;
    if (m.shape === "arrow") {
      const a = Math.atan2(y2 - y, x2 - x), L = 14 * s, sp = .5;
      const p1 = [x2 - L * Math.cos(a - sp), y2 - L * Math.sin(a - sp)], p2 = [x2 - L * Math.cos(a + sp), y2 - L * Math.sin(a + sp)];
      return { d: `M${x} ${y} L${x2} ${y2} M${p1[0]} ${p1[1]} L${x2} ${y2} L${p2[0]} ${p2[1]}`, b: [x - pad * Math.cos(a) * 1.4, y - pad * Math.sin(a) * 1.4] };
    }
    return { d: `M${x} ${y} L${x2} ${y2}`, b: [x - pad, y - pad] };
  }
  function aimSvg(m, n, s) {
    const g = geomOf(m, s);
    return `<path class="aim" data-aim="${n}" d="${g.d}" pathLength="1" stroke-dasharray="1 2" stroke-dashoffset="1" style="stroke-width:${(3.5 * s).toFixed(2)}"/>`
      + `<g class="aim-b" data-aimb="${n}" transform="translate(${g.b[0].toFixed(1)} ${g.b[1].toFixed(1)}) scale(${s.toFixed(3)})" opacity="0"><circle r="9"/><text>${n}</text></g>`;
  }
  const liHtml = (m, n) => `<li data-li="${n}"><span class="num">${n}</span><span>${esc(m.label || t("cw.mark.n").replace("{n}", n))}</span></li>`;

  async function buildExplain(spec) {
    const img = spec.image, { w: IW, h: IH } = await imageSize(img), s = IW / 400;
    const marks = (spec.marks || []).map((m) => norm(m, IW, IH));
    const bare = !marks.some((m) => m.label);
    const el = CW.frame({
      kind: "explain", icon: "image", ttl: ttlSpan(spec.title || img.name),
      body: `<div class="ex is-real${bare ? " is-bare" : ""}"><figure class="shot" data-theme="light"><svg viewBox="0 0 ${IW} ${IH}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(img.name)}">`
        + `<image href="${esc(img.src)}" width="${IW}" height="${IH}"/><g class="aims">${marks.map((m, i) => aimSvg(m, i + 1, s)).join("")}</g></svg></figure>`
        + `<ol>${marks.map((m, i) => liHtml(m, i + 1)).join("")}</ol></div>`,
    });
    return { el, size: { w: IW, h: IH } };
  }
  async function buildAnnot(spec) {
    const img = spec.image, { w: IW, h: IH } = await imageSize(img);
    const el = CW.annotWin();
    const nm = $(".ttl .nm", el), sz = $(".ttl .sz", el);
    const name = spec.title || img.name;
    nm.removeAttribute("data-i18n"); nm.innerHTML = nameHtml(name);
    sz.removeAttribute("data-i18n"); sz.textContent = `${IW}×${IH}`;
    tipName($(".ttl", el), `${name}  ${IW}×${IH}`);
    $(".stage", el).innerHTML = `<img class="cw-img" src="${esc(img.src)}" alt="" draggable="false">`;
    return { el, size: { w: IW, h: IH } };
  }
  const NUM = /^\s*[¥$€£]?\s*-?[\d,]+(\.\d+)?\s*%?\s*$/;
  const isNum = (v) => typeof v === "number" || (v !== "" && NUM.test(String(v)));
  const toNum = (v) => (typeof v === "number" ? v : parseFloat(String(v).replace(/[^\d.-]/g, "")));
  function buildTable(spec) {
    const tb = spec.table, cols = tb.columns, rows = tb.rows;
    const numCol = cols.map((_, j) => j > 0 && rows.length > 0 && rows.every((r) => isNum(r[j] ?? "")));
    const pre = cols.map((_, j) => { const v = rows.find((r) => typeof r[j] === "string")?.[j]; const m = v && /^\s*([¥$€£])/.exec(String(v)); return m ? m[1] : ""; });
    const cell = (v) => (typeof v === "number" ? v.toLocaleString("en-US") : esc(v));
    const best = typeof tb.best === "number" && tb.best > 0 && tb.best < cols.length ? tb.best : -1;
    const head = `<tr>${cols.map((c, j) => `<th${j === best ? " data-best" : ""}>${esc(c)}</th>`).join("")}</tr>`;
    const body = rows.map((r) => `<tr>${cols.map((_, j) => `<td>${cell(r[j] ?? "")}</td>`).join("")}</tr>`).join("");
    const sum = tb.sum && numCol.some(Boolean)
      ? `<tr class="sum"><td>${esc(t("cw.sum"))}</td>${cols.slice(1).map((_, k) => { const j = k + 1; if (!numCol[j]) return "<td></td>"; const total = rows.reduce((a, r) => a + toNum(r[j]), 0); return `<td><span class="v" data-sum="${total}" data-pre="${esc(pre[j])}"${j === best ? " data-best" : ""}>—</span></td>`; }).join("")}</tr>`
      : "";
    const el = CW.frame({ kind: "table", icon: "table", ttl: ttlSpan(spec.title || t("cw.tb.ttl")), body: `<div class="tb"><table><thead>${head}</thead><tbody>${body}${sum}</tbody></table></div>` });
    return { el };
  }
  /** 小さな Markdown（見出し・箇条書き・番号・表・コード・太字）。先に HTML を逃がす */
  function md(src) {
    const L = String(src ?? "").replace(/\r/g, "").split("\n"), out = [];
    const inl = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    const START = /^(#{1,6}\s|```|\s*[-*+]\s|\s*\d+[.)]\s|\s*\|)/;
    const cells = (r) => r.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    let i = 0;
    while (i < L.length) {
      const l = L[i]; let m;
      if (/^```/.test(l)) { const b = []; i++; while (i < L.length && !/^```/.test(L[i])) b.push(L[i++]); i++; out.push(`<pre data-stagger><code>${esc(b.join("\n"))}</code></pre>`); continue; }
      if ((m = /^(#{1,6})\s+(.*)$/.exec(l))) { const n = Math.min(4, m[1].length + 1); out.push(`<h${n} data-stagger>${inl(m[2])}</h${n}>`); i++; continue; }
      if (/^\s*[-*+]\s+/.test(l)) { const it = []; while (i < L.length && /^\s*[-*+]\s+/.test(L[i])) it.push(`<li data-stagger>${inl(L[i++].replace(/^\s*[-*+]\s+/, ""))}</li>`); out.push(`<ul>${it.join("")}</ul>`); continue; }
      if (/^\s*\d+[.)]\s+/.test(l)) { const it = []; while (i < L.length && /^\s*\d+[.)]\s+/.test(L[i])) it.push(`<li data-stagger>${inl(L[i++].replace(/^\s*\d+[.)]\s+/, ""))}</li>`); out.push(`<ol>${it.join("")}</ol>`); continue; }
      if (/^\s*\|.*\|\s*$/.test(l)) {
        const rs = []; while (i < L.length && /^\s*\|.*\|\s*$/.test(L[i])) rs.push(L[i++]);
        const body = rs.filter((r) => !/^\s*\|[\s:|-]+\|\s*$/.test(r)), [h, ...rest] = body;
        out.push(`<table data-stagger><thead><tr>${cells(h).map((c) => `<th>${inl(c)}</th>`).join("")}</tr></thead><tbody>${rest.map((r) => `<tr>${cells(r).map((c) => `<td>${inl(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
        continue;
      }
      if (!l.trim()) { i++; continue; }
      const p = [l]; i++;
      while (i < L.length && L[i].trim() && !START.test(L[i])) p.push(L[i++]);
      out.push(`<p data-stagger>${inl(p.join(" "))}</p>`);
    }
    return out.join("");
  }
  function buildDoc(spec) {
    return { el: CW.frame({ kind: "doc", icon: "doc", ttl: ttlSpan(spec.title || t("cw.doc.ttl")), body: `<div class="dc md">${md(spec.markdown)}</div>` }) };
  }
  async function build(spec) {
    let r;
    if (spec.demo === "sales") { r = { el: CW.explain() }; $$(".aim", r.el).forEach((p) => p.setAttribute("stroke-dasharray", "1 2")); }
    else if (spec.demo === "quotes") {
      r = { el: CW.table() };
      $('th[data-c="c"]', r.el).setAttribute("data-best", "");
      $$("[data-sum]", r.el).forEach((v, i) => { v.dataset.pre = "¥"; if (i === 2) v.setAttribute("data-best", ""); });
    }
    else if (spec.demo === "notes") r = { el: CW.doc() };
    else if (spec.demo === "lp") {
      r = { el: CW.annotWin() };
      const nm = $(".ttl .nm", r.el), name = spec.title || t("cw.file");
      nm.removeAttribute("data-i18n"); nm.innerHTML = nameHtml(name);
      tipName($(".ttl", r.el), `${name}  ${t("cw.file.sz")}`);
    }
    else if (spec.kind === "explain" && spec.image) r = await buildExplain(spec);
    else if (spec.kind === "annotate" && spec.image) r = await buildAnnot(spec);
    else if (spec.kind === "table" && spec.table) r = buildTable(spec);
    else r = buildDoc(spec);
    r.el.removeAttribute("id");
    r.el.dataset.id = spec.id;
    if (spec.demo && spec.demo !== "lp" && spec.title) { const tt = $(".ttl", r.el); tt.removeAttribute("data-i18n"); $$("[data-i18n]", tt).forEach((x) => x.removeAttribute("data-i18n")); tt.textContent = spec.title; }
    return r;
  }

  // ---------- 窓：星から出て、星へ戻る ----------
  function setPin(w, on) {
    if (w.pinned === on) return;
    const b = $('[data-act="pin"]', w.el);
    w.pinned = on;
    w.el.classList.toggle("is-pinned", on);
    b.setAttribute("aria-pressed", String(on));
    b.dataset.i18nLabel = on ? "cw.t.unpin" : "btn.pin"; A.i18n.apply(b.parentElement);
    ui.swapIcon(b, on ? "pin-on" : "pin");
    if (on) ui.sfx("tick");
    inv("content:pin", { id: w.spec.id, pinned: on });
    relayout();
  }
  function setMax(w, on) {
    const b = $('[data-act="max"]', w.el);
    if (!b || w.max === on) return;
    w.max = on;
    b.dataset.i18nLabel = on ? "cw.t.restore" : "cw.t.max"; A.i18n.apply(b.parentElement);
    ui.swapIcon(b, on ? "restore" : "max");
    inv("content:max", { id: w.spec.id, max: on });
    relayout();
  }
  async function retractAndRemove(w) {
    w.closing = true;
    await ui.retract(w.el, orb);
    w.el.remove();
    if (W.get(w.spec.id) === w) W.delete(w.spec.id);
    hitOff();
  }
  async function closeByHuman(w) {
    if (w.closing) return;
    await retractAndRemove(w);
    inv("content:closed", { id: w.spec.id });
    relayout();
  }
  function wire(w) {
    const el = w.el;
    $('[data-act="pin"]', el).addEventListener("click", () => setPin(w, !w.pinned));
    $('[data-act="close"]', el).addEventListener("click", () => closeByHuman(w));
    $('[data-act="max"]', el)?.addEventListener("click", () => setMax(w, !w.max));
    if (w.spec.kind === "annotate") {
      $("header", el).addEventListener("dblclick", (e) => { if (!e.target.closest("button, input")) setMax(w, !w.max); });
      wireMore(w);
    }
  }

  // ---------- ⋮（ほかの操作）：コピーと、表示／ソース ----------
  /** ソース：AI に渡す中身（画像の名前・大きさ・印・コメント・ひとこと）を文字で */
  function srcText(w) {
    const r = Math.round, st = w.an?.state, img = w.spec.image;
    const pos = (m) => (m.w ? `x ${r(m.x)}  y ${r(m.y)}  w ${r(m.w)}  h ${r(m.h)}` : `x ${r(m.px)}  y ${r(m.py)}`);
    const one = (m) => (m.type === "pen" ? `${t("cw.mark.pen")}  ${m.pts.length} pts`
      : m.type === "rect" ? `${t("cw.mark.rect")}  ${pos(m)}`
        : `${t("cw.mark.cmt")} ${m.no}  ${pos(m)}\n     ${m.text || ""}`);
    const marks = st?.marks || [];
    const L = [`${t("cw.src.file")}: ${$(".ttl .nm", w.el).textContent}`,
      `${t("cw.src.size")}: ${$(".ttl .sz", w.el).textContent}${img?.bytes ? `  (${Math.max(1, r(img.bytes / 1024))} KB)` : ""}`,
      "", `${t("cw.src.marks")}:`,
      ...(marks.length ? marks.map((m, i) => `  ${i + 1}. ${one(m)}`) : [`  ${t("cw.src.none")}`])];
    const note = $(".foot .ui-field", w.el)?.value.trim();
    if (note) L.push("", `${t("cw.src.note")}: ${note}`);
    return L.join("\n");
  }
  function wireMore(w) {
    const el = w.el, more = $('[data-act="more"]', el), menu = $(".cw-menu", el), cv = $(".canvas", el);
    if (!more || !menu) return;
    const items = $$("button", menu), [bCopy, bSrc] = items;
    const src = document.createElement("pre");
    src.className = "cw-src"; src.hidden = true; src.tabIndex = 0;
    cv.append(src);
    const isSrc = () => !src.hidden;
    const labels = () => {
      $("span", bCopy).dataset.i18n = isSrc() ? "cw.m.copy.src" : "cw.m.copy.img";
      $("span", bSrc).dataset.i18n = isSrc() ? "cw.m.view" : "cw.m.src";
      A.i18n.apply(menu);
    };
    const swap = (b, ic) => { const s = $(".ico", b); if (s) s.outerHTML = ui.icon(ic, "sm"); };
    const open = () => {
      if (!menu.hidden) return;
      labels(); swap(bSrc, isSrc() ? "image" : "code");
      more.setAttribute("aria-expanded", "true");
      ui.show(menu, { y: 0, scale: .97 });
      bCopy.focus({ preventScroll: true });
    };
    const close = (back) => {
      more.setAttribute("aria-expanded", "false");
      if (back) more.focus({ preventScroll: true });
      return menu.hidden ? Promise.resolve() : ui.hide(menu, { y: 0, scale: .97 });
    };
    w.menu = { open, close, isOpen: () => !menu.hidden && more.getAttribute("aria-expanded") === "true" };
    more.addEventListener("click", () => (w.menu.isOpen() ? close() : open()));
    items.forEach((b, i) => {
      b.addEventListener("pointerenter", () => ui.fade(b, { "--h": 1 }, "--dur-fast"));
      b.addEventListener("pointerleave", () => ui.fade(b, { "--h": 0 }, "--dur-fast"));
      b.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus(); }
      });
    });
    const setSrc = (on) => {
      if (on) { src.textContent = srcText(w); ui.show(src, { y: 0, scale: 1 }); } else ui.hide(src, { y: 0, scale: 1 });
      el.classList.toggle("is-src", on);
      // ソースの表示中は描画の道具を隠して押せなくする（表示に戻すと元どおり）
      $$(".tools-seg, .one, .grp", el).forEach((x) => { x.inert = on; });
    };
    w.setSrc = setSrc;
    // 書き込みが変わったら、ソースも書き直す
    new MutationObserver(() => { if (isSrc()) src.textContent = srcText(w); }).observe($(".ov [data-mk]", el), { childList: true });
    $(".foot .ui-field", el)?.addEventListener("input", () => { if (isSrc()) src.textContent = srcText(w); });
    bSrc.addEventListener("click", async () => { const on = !isSrc(); await close(); setSrc(on); });
    bCopy.addEventListener("click", async () => {
      const text = isSrc() ? srcText(w) : undefined;
      await close();
      let rect;
      if (text === undefined) { await frame(); await frame(); const r = cv.getBoundingClientRect(); rect = { x: r.left, y: r.top, width: r.width, height: r.height }; }
      const res = await inv("content:copy", { id: w.spec.id, rect, text });
      if (!res?.ok && bridge) return;
      ui.sfx("tick");
      more.dataset.i18nLabel = "cw.m.copied"; A.i18n.apply(more.parentElement); ui.swapIcon(more, "check");
      await wait("--dur-slow", 3);
      more.dataset.i18nLabel = "cw.t.more"; A.i18n.apply(more.parentElement); ui.swapIcon(more, "more");
    });
  }
  // ⋮ の外を押したら畳む
  addEventListener("pointerdown", (e) => {
    for (const w of W.values()) if (w.menu?.isOpen() && !(e.target instanceof Element && e.target.closest(".cw-menu, [data-act=\"more\"]") && w.el.contains(e.target))) w.menu.close();
  }, true);

  // ---------- Esc：いちばん上の、固定していない窓を閉じる（窓に焦点があるときだけ届く） ----------
  // 書き込みの途中の Esc（コメントの確定・選択の解除・一覧を畳む）は cw-annot.js が先に取る（defaultPrevented）
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.repeat) return;
    const menu = [...W.values()].find((w) => w.menu?.isOpen());
    if (menu) { e.preventDefault(); menu.menu.close(true); return; }
    if (e.target instanceof Element && e.target.matches("input, textarea, [contenteditable]")) return;
    const z = (w) => +w.el.style.zIndex || 0;
    const top = [...W.values()].filter((w) => !w.closing && !w.pinned).sort((a, b) => z(b) - z(a) || b.order - a.order)[0];
    if (top) { e.preventDefault(); closeByHuman(top); }
  });

  async function doOpen({ spec, pinned, replace }) {
    const { el, size } = await build(spec);
    const w = { spec, el, pinned: false, max: false, order: ++orderSeq, an: null, closing: false };
    W.set(spec.id, w);
    wins.append(el);
    CW.weeks(el); ui.mount(el);
    wire(w);
    if (pinned) setPin(w, true);
    if (spec.kind === "annotate") w.an = CW.annot(el, { size: spec.demo ? undefined : size, onBeforeSend: (out) => sendAnnotation(w, out, size), onSend: () => {} });
    const old = replace ? W.get(replace) : null;
    if (old) old.closing = true;
    relayout();
    if (old) retractAndRemove(old);
    await ui.emerge(el, orb);
    refont(el);
    if (w.an) {
      w.an.fit(true);
      if (spec.marks?.length) drawAm(w, spec.marks, size);
    }
    if (spec.kind === "explain") await explainStep(w);
    if (spec.kind === "table") await tableStep(w);
    if (spec.demo === "notes") say(t("cw.line.doc"));
    if (spec.demo === "lp") say(t("cw.line.ann"));
  }

  // ---------- ① 説明：AI が図に線を引く ----------
  async function explainStep(w) {
    const el = w.el, svg = $(".shot svg", el);
    const todo = $$(".aim:not([data-done])", el);
    if (!todo.length) return;
    if (w.spec.demo === "sales") say(t("cw.line.explain"));
    const vb = svg.viewBox.baseVal;
    for (const path of todo) {
      const n = path.dataset.aim, badge = $(`[data-aimb="${n}"]`, el), li = $(`[data-li="${n}"]`, el);
      path.dataset.done = "1";
      if (!el.isConnected || w.closing) return;
      const r = ui.rel(svg, desk), k = Math.min(r.w / vb.width, r.h / vb.height);
      const ox = r.x + (r.w - vb.width * k) / 2, oy = r.y + (r.h - vb.height * k) / 2;
      const Lt = path.getTotalLength();
      const P = (q) => { const p = path.getPointAtLength(Lt * q); return { x: ox + p.x * k, y: oy + p.y * k }; };
      const bb = path.getBBox(), pad = ui.num("--sp-2");
      ui.spot(hl, { x: ox + bb.x * k - pad, y: oy + bb.y * k - pad, w: bb.width * k + pad * 2, h: bb.height * k + pad * 2 });
      const s = P(0); await aiGo(s.x, s.y);
      const flag = "aim" + n, st = { p: 0 };
      const run = (to, part) => ui.animate(st, { p: to }, {
        duration: ui.reduce ? 0 : ui.sec("--dur-slow") * 2 * part, ease: "easeInOut",
        onUpdate: () => { path.setAttribute("stroke-dashoffset", String(1 - st.p)); const q = P(st.p); ui.animate(gh, { x: q.x, y: q.y }, { duration: 0 }); },
      });
      if (H.hold.has(flag)) { await run(.55, .55); await mark(flag); await run(1, .45); } else { await run(1, 1); reached(flag).res(); }
      path.setAttribute("stroke-dashoffset", "0");
      ui.sfx("tick"); if (badge) ui.fade(badge, { opacity: 1 }, "--dur-base");
      if (li) ui.show(li, { scale: 1 });
      await wait("--dur-beat", .4);
    }
  }
  /** AI が印を足す（説明の窓は線を引く。書き込みの窓は AI の色の線で重ねる） */
  async function doDraw({ id, marks }) {
    const w = W.get(id); if (!w || !marks?.length) return;
    if (w.spec.kind === "annotate") { drawAm(w, marks); return; }
    if (w.spec.kind !== "explain") return;
    const svg = $(".shot svg", w.el), vb = svg.viewBox.baseVal, s = vb.width / 400;
    const g = $(".aims", svg), ol = $(".ex ol", w.el);
    let n = $$("[data-aim]", w.el).length;
    const nm = marks.map((m) => norm(m, vb.width, vb.height));
    g.insertAdjacentHTML("beforeend", nm.map((m) => aimSvg(m, ++n, s)).join(""));
    n -= nm.length;
    ol.insertAdjacentHTML("beforeend", nm.map((m) => liHtml(m, ++n)).join(""));
    if (nm.some((m) => m.label)) $(".ex", w.el).classList.remove("is-bare");
    await explainStep(w);
  }
  function drawAm(w, marks, size) {
    const ov = $(".ov", w.el), vb = ov.viewBox.baseVal, IW = size?.w || vb.width, IH = size?.h || vb.height;
    const g = $("[data-am]", ov);
    g.insertAdjacentHTML("beforeend", marks.map((m) => `<path class="am" d="${geomOf(norm(m, IW, IH), IW / 400).d}"/>`).join(""));
    ui.fade(g, { opacity: [0, 1] }, "--dur-base");
  }

  // ---------- ② 表：AI が合計を足す ----------
  const fmtSum = (v, n) => (v.dataset.pre || "") + Math.round(n).toLocaleString("en-US");
  async function tableStep(w) {
    const el = w.el, sums = $$("[data-sum]", el), th = $("th[data-best]", el);
    if (!sums.length && !th) return;
    if (w.spec.demo === "quotes") say(t("cw.line.table"));
    for (const v of sums) {
      if (w.closing) return;
      await aiClick(v.closest("td"));
      v.classList.add("is-ai");
      const st = { n: 0 }, to = +v.dataset.sum;
      await ui.animate(st, { n: to }, { duration: ui.reduce ? 0 : ui.sec("--dur-slow"), ease: "easeOut", onUpdate: () => { v.textContent = fmtSum(v, st.n); } });
      v.textContent = fmtSum(v, to);
    }
    if (th) {
      await aiClick(th);
      th.classList.add("best");
      const v = $("[data-sum][data-best]", el);
      if (v) { v.insertAdjacentHTML("beforeend", ui.icon("check", "sm")); ui.bulge(v, 1.08); }
      ui.sfx("done");
      await wait("--dur-beat", .5);
    }
  }

  // ---------- ③ 書き込みを AI に渡す ----------
  async function sendAnnotation(w, out, size) {
    await frame(); await frame();
    const IW = size?.w || out.size.w, IH = size?.h || out.size.h;
    const comments = out.marks.filter((m) => m.type === "cmt").map((m) => (m.w
      ? { no: m.no, text: m.text, x: clamp01(m.x / IW), y: clamp01(m.y / IH), w: clamp01(m.w / IW), h: clamp01(m.h / IH) }
      : { no: m.no, text: m.text, x: clamp01(m.px / IW), y: clamp01(m.py / IH), w: 0, h: 0 }));
    const r = $(".canvas", w.el).getBoundingClientRect();
    const res = await inv("content:sendAnnotation", { id: w.spec.id, rect: { x: r.left, y: r.top, width: r.width, height: r.height }, comments, note: out.note, count: out.count });
    w.sent = res;
    say(out.comments === 2 ? t("cw.line.got") : t("cw.line.gotn").replace("{n}", out.count));
    // 本物の AI に送った回は AI が線で答える。デモの「見出しを直す」演出は、AI のいない画面写しのときだけ
    if (w.spec.demo === "lp" && !res?.turnId) enqueue(() => respond(w));
    return res;
  }
  /** デモの LP：受け取った書き込みどおりに、Albireo が見出しとボタンを直す（モックの respond と同じ動き）。
   *  枠は AI の色（金）、名札は AI のカーソルの 1 つだけ */
  async function respond(w) {
    const h = $(".lp h1", w.el), cta = $(".lp .cta", w.el);
    if (!h || !cta) return;
    setMode("thinking"); await wait("--dur-beat", .8);
    if (w.closing) return;
    setMode("operating");
    await aiClick(h);
    await ui.fade(h, { opacity: 0 }, "--dur-fast");
    h.dataset.i18n = "cw.lp.h1b"; A.i18n.apply(h.parentElement);
    await ui.fade(h, { opacity: 1 }, "--dur-base");
    await aiClick(cta);
    ui.fade(cta, { "--on": 1 }, "--dur-slow");
    await wait("--dur-beat", .6);
    await mark("fix");
    aiOff(); setMode("speaking"); ui.sfx("done"); say(t("cw.line.fixed"));
    await wait("--dur-beat", 1);
  }

  // ---------- AI が閉じる・固定した窓を指す ----------
  async function doClose({ id }) {
    const w = W.get(id);
    if (!w || w.closing) { inv("content:closed", { id }); return; }
    if (w.spec.demo) say(t("cw.line.close"));
    await aiClick($('[data-act="close"]', w.el));
    ui.spot(hl, box(w.el));
    await mark("closing");
    await wait("--dur-beat", .2);
    await retractAndRemove(w);
    inv("content:closed", { id });
    relayout();
    await wait("--dur-beat", .25);
  }
  async function doPinTouch({ id }) {
    const w = W.get(id); if (!w) return;
    const b = $('[data-act="pin"]', w.el), r = box(b);
    if (w.spec.demo) say(t("cw.line.kept"));
    ui.spot(hl, r);
    await aiGo(r.x + r.w * .5, r.y + r.h + ui.num("--sp-3"));
    ui.bulge(b, 1.2);
    await mark("kept");
    await wait("--dur-beat", 1.2);
  }

  // ---------- 本体からの合図 ----------
  bridge?.on("content:open", (p) => enqueue(() => doOpen(p)));
  bridge?.on("content:close", (p) => enqueue(() => doClose(p)));
  bridge?.on("content:pinTouch", (p) => enqueue(() => doPinTouch(p)));
  bridge?.on("content:draw", (p) => enqueue(() => doDraw(p)));
  bridge?.on("content:orb", (r) => { placeOrb(r); relayout(); });

  // ---------- 透明な窓：窓の上だけマウスを受ける。押したら焦点をもらう ----------
  let over = false;
  function hitOff() { if (!SHOT && over) { over = false; inv("content:hit", { over: false }); } }
  if (!SHOT) {
    addEventListener("mousemove", (e) => {
      const o = !!(e.target instanceof Element && e.target.closest(".b-win"));
      if (o !== over) { over = o; inv("content:hit", { over: o }); }
    });
    addEventListener("pointerdown", (e) => { if (e.target instanceof Element && e.target.closest(".b-win")) inv("content:focus"); }, true);
  }

  // ---------- 画面写しの台本（人の手：ピン・書き込み・最大化・送る） ----------
  const REST = () => { const r = ui.rel($(".pdoc"), desk); return { x: r.x + r.w * .66, y: r.y + r.h * .5 }; };
  if (SHOT) ui.animate(rcur, REST(), { duration: 0 });
  async function handTo(el, fx = .5, fy = .5) { const r = ui.rel(el, desk); await ui.move(rcur, { x: r.x + r.w * fx, y: r.y + r.h * fy }, "glide"); }
  async function handPress() { await ui.move(rcur, { scale: .82 }, "press"); ui.move(rcur, { scale: 1 }, "pop"); ui.sfx("tick"); }
  async function handClick(el) { await handTo(el); await handPress(); el.click(); await wait("--dur-beat", .3); }
  async function handDrag(w, tool, a, b) {
    const an = w.an;
    await ui.move(rcur, an.imgToDesk(a.x, a.y, desk), "glide");
    await ui.move(rcur, { scale: .82 }, "press");
    an.beginDraft(tool, a.x, a.y);
    if (b) {
      const st = { p: 0 };
      await ui.animate(st, { p: 1 }, {
        duration: ui.reduce ? 0 : ui.sec("--dur-slow") * 1.4, ease: "easeInOut",
        onUpdate: () => { const ix = ui.lerp(a.x, b.x, st.p), iy = ui.lerp(a.y, b.y, st.p); an.updateDraft(ix, iy); ui.animate(rcur, an.imgToDesk(ix, iy, desk), { duration: 0 }); },
      });
      an.updateDraft(b.x, b.y);
    }
    ui.move(rcur, { scale: 1 }, "pop");
    return an.commitDraft();
  }
  const first = (kind) => [...W.values()].filter((w) => !w.closing && (!kind || w.spec.kind === kind)).sort((a, b) => a.order - b.order)[0];
  const ACTS = {
    async settle() { releaseAll(); await idle(); await wait("--dur-beat", .5); },
    async pin() { await idle(); const w = first(); if (w) { await handClick($('[data-act="pin"]', w.el)); await ui.move(rcur, REST(), "glide"); await wait("--dur-beat", .5); } },
    async annotate() {
      await idle();
      const w = first("annotate"); if (!w) return;
      const tool = (v) => $(`.tools-seg [data-v="${v}"]`, w.el), p = 22;
      const h1 = $(".lp h1", w.el), cta = $(".lp .cta", w.el);
      await handClick(tool("rect"));
      const h = w.an.elRect(h1);
      await handDrag(w, "rect", { x: h.x - p, y: h.y - p }, { x: h.x + h.w + p, y: h.y + h.h + p });
      await handClick(tool("cmt"));
      let m = await handDrag(w, "cmt", { x: h.x + h.w + p * 2, y: h.y + h.h * .3 }, null);
      if (m) await w.an.typeInto(m, t("cw.c1"));
      const c = w.an.elRect(cta);
      m = await handDrag(w, "cmt", { x: c.x - p, y: c.y - p }, { x: c.x + c.w + p, y: c.y + c.h + p });
      if (m) await w.an.typeInto(m, t("cw.c2"));
      await wait("--dur-beat", .5);
    },
    /** 書き込みを隠す「目」を押す */
    async eye() { const w = first("annotate"); if (w) { await handClick($(".eye", w.el)); await ui.move(rcur, REST(), "glide"); await wait("--dur-beat", .5); } },
    /** ⋮ を開く・ソースを見る */
    async more() { const w = first("annotate"); if (w) { await handClick($('[data-act="more"]', w.el)); await wait("--dur-beat", .5); } },
    async src() { const w = first("annotate"); if (w) { await handClick($('.cw-menu [data-m="src"]', w.el)); await ui.move(rcur, REST(), "glide"); await wait("--dur-beat", .5); } },
    async max() { const w = first("annotate"); if (w) { await handClick($('[data-act="max"]', w.el)); await wait("--dur-slow", 2); } },
    /** 見出しの名前にカーソルを載せて、全部の名前（ホバーの札）を出す */
    async tipname() { const w = first("annotate"); if (!w) return; const tt = $(".ttl", w.el); await handTo(tt); ui.showTip(tt, true); await wait("--dur-beat", .5); },
    async tipoff() { ui.hideTip(); await ui.move(rcur, REST(), "glide"); await wait("--dur-beat", .5); },
    async send() {
      const w = first("annotate"); if (!w) return;
      await handTo($('[data-act="send"]', w.el)); await handPress();
      $('[data-act="send"]', w.el).click();
      for (let i = 0; i < 100 && w.an.count(); i++) await wait("--dur-fast", 1);
      await ui.move(rcur, REST(), "glide");
      await wait("--dur-beat", 1);
    },
  };
  bridge?.on("content:shot", async ({ name }) => {
    // 例：「many:hold=kept,go=closing:xyz」…止める所を先に決め、放してから、止める所に来るのを待つ
    const parts = (String(name).split(":")[1] || "").split(",").filter(Boolean);
    try {
      const holds = parts.filter((p) => p.startsWith("hold=")).map((p) => p.slice(5));
      holds.forEach(hold);
      parts.filter((p) => p.startsWith("go=")).forEach((p) => release(p.slice(3)));
      for (const p of parts) if (ACTS[p]) await ACTS[p]();
      if (holds.length) {
        await Promise.race([Promise.all(holds.map((f) => reached(f).p)), wait("--dur-beat", 20)]);
        await wait("--dur-fast", 1);
      }
    } catch (e) { console.error("content:shot", e); }
    inv("content:shotReady", { name });
  });

  // ---------- 用意ができた ----------
  addEventListener("albireo:lang", () => CW.weeks(document));
  // 設定で明暗・言葉を変えたら、開いている窓にもその場で当てる（A の共通の口 liveSettings。撮影の窓は ?theme= のまま）
  if (!SHOT) liveSettings();
  inv("content:ready").then((r) => { if (r?.orb) placeOrb(r.orb); relayout(); });
  window.__albireoContent = { W, relayout, md };
})();
