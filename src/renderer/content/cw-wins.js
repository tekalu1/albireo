// コンテンツの窓：窓の枠と、中身 4 つ（説明の図・書き込む画像・表・文書）を組み立てる。
// 土台（parts.js）に無いアイコンは、ここで #albireo-icons に足す（土台への提案は報告に書く）。
(() => {
  const A = window.Albireo, { ui } = A;
  const t = (k) => A.i18n.t(k);
  const CW = (A.cw = A.cw || {});

  const ICONS = {
    image: '<rect x="3.5" y="5" width="17" height="14" rx="2.2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4.5 4 3.5 3-2.5 4.5 3.5"/>',
    table: '<rect x="3.5" y="5" width="17" height="14" rx="2.2"/><path d="M3.5 10h17M3.5 14.5h17M9.5 10v9"/>',
    pencil: '<path d="M15.5 4.5l4 4L9 19l-4.8.8.8-4.8z"/><path d="M13.5 6.5l4 4"/>',
    rect: '<rect x="4.5" y="6" width="15" height="12" rx="1.6"/>',
    comment: '<path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5h-7l-4.5 3.5V17.5H5A1.5 1.5 0 0 1 3.5 16V7A1.5 1.5 0 0 1 5 5.5z"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    "eye-off": '<path d="M9.9 5.8A10 10 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.7 3.4M6.4 7.2C3.9 9 2.5 12 2.5 12S6 18.5 12 18.5c1.9 0 3.5-.6 4.9-1.5M9.9 9.9a3 3 0 0 0 4.2 4.2M4 4l16 16"/>',
    plus: '<path d="M12 5.5v13M5.5 12h13"/>',
    minus: '<path d="M5.5 12h13"/>',
    more: '<circle class="fill" cx="6" cy="12" r="1.5"/><circle class="fill" cx="12" cy="12" r="1.5"/><circle class="fill" cx="18" cy="12" r="1.5"/>',
    restore: '<rect x="4.5" y="8.5" width="11" height="11" rx="1.6"/><path d="M8.5 8.5V6a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 19.5 6v8a1.5 1.5 0 0 1-1.5 1.5h-2.5"/>',
    "pin-on": '<path class="fill" d="M9.5 4h5l-.8 5.5L17 13H7l3.3-3.5z"/><path d="M12 13v7"/>',
    copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6A1.5 1.5 0 0 0 14 4.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>',
    code: '<path d="M9 7.5L4.5 12 9 16.5M15 7.5l4.5 4.5-4.5 4.5"/>',
  };
  CW.icons = () => {
    ui.sprite();
    const s = document.getElementById("albireo-icons");
    // 土台へ上がったものは土台の形を使い、無いものだけ足す（1 つで判定すると、上がった後に残りが足されない）
    const add = Object.entries(ICONS).filter(([k]) => !document.getElementById(`i-${k}`));
    if (add.length) s.insertAdjacentHTML("beforeend", add.map(([k, v]) => `<symbol id="i-${k}" viewBox="0 0 24 24">${v}</symbol>`).join(""));
  };

  // 窓の見出しの小さなボタン
  const btn = (act, icon, label, extra = "") =>
    `<button class="ui-btn" type="button" data-size="sm" data-act="${act}" data-icon="${icon}" data-i18n-label="${label}" data-tip data-tip-side="bottom"${extra}></button>`;
  CW.btn = btn;
  const PIN_CLOSE = btn("pin", "pin", "btn.pin", ' aria-pressed="false"') + btn("close", "close", "btn.close");

  /** 窓の枠。中身（body）と見出しの道具（head）を差し込む */
  function frame({ id, kind, icon, ttl, head = "", tools = "", body, slot = "a" }) {
    const w = document.createElement("section");
    w.className = "b-win cw"; if (id) w.id = id;
    w.dataset.kind = kind; w.dataset.slot = slot; w.hidden = true;
    w.innerHTML = `<header><span class="kind" data-icon="${icon}" data-icon-size="sm"></span>${ttl}${head}<span class="tools">${tools}${PIN_CLOSE}</span></header><div class="body">${body}</div>`;
    return w;
  }
  CW.frame = frame;

  // ---------- ① 説明の図：売上の週報（Albireo が線を引く） ----------
  const PTS = [[60, 160], [134, 152.5], [208, 190], [281, 175], [355, 164]];
  const LINE = "M" + PTS.map((p) => p.join(" ")).join(" L");
  const KPI = [
    { x: 18, l: "cw.sh.sales", d: "−12%", v: "¥4.2M" },
    { x: 143, l: "cw.sh.ret", d: "×2.0", vk: "cw.sh.ret.v" },
    { x: 268, l: "cw.sh.new", d: "+8%", vk: "cw.sh.new.v" },
  ];
  // Albireo の印：1 は 3 週目を囲む、2 は返品へ向かう矢印、3 は新規の下線
  CW.AIMS = [
    { d: "M235 185 C 232 172, 188 169, 181 181 C 175 195, 194 210, 215 207 C 234 205, 240 191, 230 181", b: [240, 172] },
    { d: "M199 169 C 188 148, 185 125, 195 105 M188 111 L195 104 L201 112", b: [181, 138] },
    { d: "M276 95 C 306 98, 341 97, 374 93", b: [384, 96] },
  ];
  function dash() {
    const kpi = KPI.map((k) => `<rect class="d-card" x="${k.x}" y="42" width="115" height="58" rx="8"/>`
      + `<text class="d-l" x="${k.x + 10}" y="61" data-i18n="${k.l}"></text>`
      + `<text class="d-dl" x="${k.x + 105}" y="61" text-anchor="end">${k.d}</text>`
      + `<text class="d-v" x="${k.x + 10}" y="89"${k.vk ? ` data-i18n="${k.vk}"` : ""}>${k.v || ""}</text>`).join("");
    const grid = [135, 160, 185, 210].map((y) => `M40 ${y}H370`).join("");
    const wk = PTS.map(([x], i) => `<text class="d-wk" x="${x}" y="227" text-anchor="middle" data-wk="${i + 1}"></text>`).join("");
    const pts = PTS.map(([x, y]) => `<circle class="d-pt" cx="${x}" cy="${y}" r="3.5"/>`).join("");
    const aims = CW.AIMS.map((m, i) => `<path class="aim" data-aim="${i + 1}" d="${m.d}" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1"/>`
      + `<g class="aim-b" data-aimb="${i + 1}" transform="translate(${m.b[0]} ${m.b[1]})" opacity="0"><circle r="9"/><text>${i + 1}</text></g>`).join("");
    return `<svg viewBox="0 0 400 250" role="img" data-i18n-label="cw.sh.ttl">`
      + `<rect class="d-pg" width="400" height="250"/><text class="d-t" x="18" y="28" data-i18n="cw.sh.ttl"></text>${kpi}`
      + `<rect class="d-card" x="18" y="110" width="365" height="122" rx="8"/><path class="d-grid" d="${grid}"/>`
      + `<path class="d-area" d="${LINE} L355 212 L60 212Z"/><path class="d-line" d="${LINE}"/>${pts}${wk}`
      + `<g class="aims">${aims}</g></svg>`;
  }
  /** 週の名前（言葉を変えたら付け直す） */
  CW.weeks = (root) => root.querySelectorAll("[data-wk]").forEach((el) => { el.textContent = t("cw.sh.wkn").replace("{n}", el.dataset.wk); });
  CW.explain = () => frame({
    id: "wEx", kind: "explain", icon: "image", slot: "a",
    ttl: '<span class="ttl" data-i18n="cw.ex.ttl"></span>',
    body: `<div class="ex"><figure class="shot" data-theme="light">${dash()}</figure>`
      + `<ol>${[1, 2, 3].map((n) => `<li data-li="${n}"><span class="num">${n}</span><span data-i18n="cw.ex.${n}"></span></li>`).join("")}</ol></div>`,
  });

  // ---------- ② 書き込む画像：LP の案（人が線とコメントを書いて渡す） ----------
  const TOOLS = [["select", "cursor", "cw.t.select", "cw.k.v"], ["hand", "hand", "cw.t.hand", "cw.k.h"], ["pen", "pencil", "cw.t.pen", "cw.k.p"], ["rect", "rect", "cw.t.rect", "cw.k.r"], ["cmt", "comment", "cw.t.cmt", "cw.k.c"]];
  CW.TOOLS = TOOLS;
  CW.toolsSeg = (cur = "select") => `<div class="ui-seg tools-seg" role="group">${TOOLS.map(([v, ic, lb, k]) =>
    `<button type="button" data-v="${v}" data-icon="${ic}" data-icon-size="sm" data-i18n-label="${lb}" data-kbd="${k}" data-tip data-tip-side="bottom" aria-pressed="${v === cur}"></button>`).join("")}</div>`;
  CW.lp = () => `<div class="lp"><div class="nav"><span class="brand"><span data-icon="sparkle"></span><span data-i18n="cw.lp.brand"></span></span>`
    + `<span data-i18n="cw.lp.nav1"></span><span data-i18n="cw.lp.nav2"></span></div>`
    + `<div class="hero"><h1 data-i18n="cw.lp.h1"></h1><p class="sub" data-i18n="cw.lp.sub"></p><span class="cta" data-i18n="cw.lp.cta"></span></div>`
    + `<div class="lp-shot"><i></i><i></i><i></i></div></div>`;
  CW.annotHead = (cur = "select") => CW.toolsSeg(cur)
    + btn("one", "cursor", "cw.t.select").replace('class="ui-btn"', 'class="ui-btn one"')
    + `<span class="grp"><button class="ui-btn cnt is-zero" type="button" data-act="list" data-i18n-label="cw.t.list" data-tip data-tip-side="bottom" aria-pressed="false">${ui.icon("comment", "sm")}<span class="n">0</span></button>`
    + btn("zx", "minus", "cw.t.zout").replace('class="ui-btn"', 'class="ui-btn zx"')
    + `<button class="ui-btn zm" type="button" data-size="sm" data-act="zm" data-i18n-label="cw.t.zoom" data-tip data-tip-side="bottom">100%</button>`
    + btn("zi", "plus", "cw.t.zin").replace('class="ui-btn"', 'class="ui-btn zi"')
    + btn("eye", "eye", "cw.t.eye", ' aria-disabled="true"').replace('class="ui-btn"', 'class="ui-btn eye"') + "</span>";
  CW.annotWin = () => frame({
    id: "wAn", kind: "image", icon: "image", slot: "full",
    ttl: '<span class="ttl"><span class="nm" data-i18n="cw.file"></span><span class="sz" data-i18n="cw.file.sz"></span></span>',
    head: CW.annotHead(),
    tools: btn("more", "more", "cw.t.more", ' aria-haspopup="menu" aria-expanded="false"').replace('class="ui-btn"', 'class="ui-btn more"') + btn("max", "max", "cw.t.max"),
    // ⋮ の中：コピーと、表示／ソースの切り替え（線の色は固定なので、色の選択は置かない）
    body: `<div class="cw-menu" role="menu" hidden>`
      + `<button type="button" role="menuitem" data-m="copy">${ui.icon("copy", "sm")}<span data-i18n="cw.m.copy.img"></span></button>`
      + `<button type="button" role="menuitem" data-m="src">${ui.icon("code", "sm")}<span data-i18n="cw.m.src"></span></button></div>`
      + `<div class="an"><div class="canvas" tabindex="0" data-tool="select">`
      + `<div class="layer" data-theme="light"><div class="stage">${CW.lp()}</div>`
      + `<svg class="ov" viewBox="0 0 1280 1040"><g data-am></g><g data-mk></g><g data-sel></g></svg></div>`
      + `<div class="pins" data-theme="light"></div>`
      + `<aside class="list" hidden><header><span class="ttl" data-i18n="cw.list.ttl"></span>${btn("list-x", "close", "btn.close")}</header><ol></ol></aside></div>`
      + `<div class="foot"><span class="n"></span><input class="ui-field" type="text" data-i18n-ph="cw.note.ph">`
      + `<button class="ui-btn" type="button" data-size="sm" data-variant="pri" data-act="send" data-icon="send" data-i18n-label="btn.send" data-tip data-tip-side="top" aria-disabled="true"></button></div></div>`,
  });

  // ---------- ③ 表：見積もりの比べ（Albireo が合計を足す） ----------
  const ROWS = [["cw.tb.mo", "¥12,000", "¥9,800", "¥15,000"], ["cw.tb.init", "¥50,000", "¥120,000", "¥0"]];
  CW.SUMS = [194000, 237600, 180000];
  CW.table = () => frame({
    id: "wTb", kind: "table", icon: "table", slot: "b",
    ttl: '<span class="ttl" data-i18n="cw.tb.ttl"></span>',
    body: `<div class="tb"><table><thead><tr><th data-i18n="cw.tb.item"></th>${["a", "b", "c"].map((c) => `<th data-c="${c}" data-i18n="cw.tb.${c}"></th>`).join("")}</tr></thead><tbody>`
      + ROWS.map(([k, ...v]) => `<tr><td data-i18n="${k}"></td>${v.map((x) => `<td>${x}</td>`).join("")}</tr>`).join("")
      + `<tr class="opt"><td data-i18n="cw.tb.sup"></td><td data-i18n="cw.tb.mail"></td><td data-i18n="cw.tb.tel"></td><td data-i18n="cw.tb.chat"></td></tr>`
      + `<tr class="sum"><td data-i18n="cw.tb.sum"></td>${CW.SUMS.map((s, i) => `<td><span class="v" data-sum="${s}" data-i="${i}">—</span></td>`).join("")}</tr>`
      + `</tbody></table></div>`,
  });
  CW.yen = (n) => "¥" + Math.round(n).toLocaleString("en-US");

  // ---------- ④ 文書：会議の要点 ----------
  CW.doc = () => frame({
    id: "wDoc", kind: "doc", icon: "doc", slot: "br",
    ttl: '<span class="ttl" data-i18n="cw.doc.ttl"></span>',
    body: `<div class="dc"><ol>${[1, 2, 3].map((n) => `<li data-stagger data-i18n="cw.doc.${n}"></li>`).join("")}</ol></div>`,
  });
})();
