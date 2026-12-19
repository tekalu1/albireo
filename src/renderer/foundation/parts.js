// Albireo の共通部品の動き（motion.dev 15.0.3 の UMD を先に読む）。window.Albireo.ui に載せる。
// 決まり：位置・大きさ・回転はばね（spring(kind)）、色・透明度は時間（time(name)）。
//         「動きを減らす」では transform を動かさず、透明度と色だけにする（move() が面倒を見る）。
//         数値は tokens.css から読む。ここに秒や px を直に書かない（lint.py）。
(function () {
  const { animate, hover, press, stagger } = window.Motion;
  const root = document.documentElement;
  const params = new URLSearchParams(location.search);
  const systemReduce = matchMedia("(prefers-reduced-motion: reduce)").matches || params.get("reduce") === "1";

  let reduce = systemReduce;

  // ---------- トークンを読む ----------
  const cs = () => getComputedStyle(root);
  const num = (name) => parseFloat(cs().getPropertyValue(name));
  const sec = (name) => { const v = cs().getPropertyValue(name).trim(); return v.endsWith("ms") ? parseFloat(v) / 1000 : parseFloat(v); };
  const spring = (kind) => ({ type: "spring", duration: num(`--spr-${kind}`), bounce: num(`--spr-${kind}-b`) });
  const time = (name = "--dur-fade", ease = "easeOut") => ({ duration: sec(name), ease });
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  /** 位置・大きさ（ばね）と色・透明度（時間）を 1 回で動かす。reduce では transform を一気に終える */
  function move(el, kf, kind = "move", fadeName = "--dur-fade") {
    const tf = {}, other = {};
    for (const k of Object.keys(kf)) (/^(x|y|scale|scaleX|scaleY|rotate|width|height|left|top)$/.test(k) ? tf : other)[k] = kf[k];
    if (reduce) {
      const a = animate(el, tf, { duration: 0 });
      a.complete();
      return Object.keys(other).length ? animate(el, other, time(fadeName)) : a;
    }
    const opt = { ...spring(kind) };
    for (const k of Object.keys(other)) opt[k] = time(fadeName);
    return animate(el, kf, opt);
  }
  const fade = (el, kf, name = "--dur-fade") => animate(el, kf, time(name));

  // ---------- アイコン ----------
  const ICONS = {
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
    "mic-off": '<path d="M15 10V6a3 3 0 0 0-5.6-1.5M9 9.5V11a3 3 0 0 0 4.8 2.4M5.5 11a6.5 6.5 0 0 0 10.9 4.8M18.5 11a6.4 6.4 0 0 1-.5 2.5M12 17.5V21M4 4l16 16"/>',
    settings: '<path d="M4 7.5h8.5M17.5 7.5H20M4 16.5h2.5M11.5 16.5H20"/><circle cx="15" cy="7.5" r="2.5"/><circle cx="9" cy="16.5" r="2.5"/>',
    send: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    stop: '<rect x="7" y="7" width="10" height="10" rx="2.2" class="fill"/>',
    close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    pin: '<path d="M9.5 4h5l-.8 5.5L17 13H7l3.3-3.5zM12 13v7"/>',
    power: '<path d="M12 3.5v7.5M7.2 6.3a7 7 0 1 0 9.6 0"/>',
    keyboard: '<rect x="3" y="6" width="18" height="12" rx="2.5"/><path d="M7 10h.01M10.3 10h.01M13.6 10h.01M17 10h.01M7.5 14h9"/>',
    cursor: '<path d="M5.5 3.5l13 6.6-5.6 1.9-2 5.6z"/>',
    sparkle: '<path d="M12 3c.6 4.3 2.7 6.4 7 7-4.3.6-6.4 2.7-7 7-.6-4.3-2.7-6.4-7-7 4.3-.6 6.4-2.7 7-7z"/>',
    "chev-l": '<path d="M14.5 6l-6 6 6 6"/>',
    "chev-r": '<path d="M9.5 6l6 6-6 6"/>',
    "chev-d": '<path d="M6 9.5l6 6 6-6"/>',
    window: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 9.5h18"/>',
    min: '<path d="M6.5 12h11"/>',
    max: '<rect x="6.5" y="6.5" width="11" height="11" rx="2"/>',
    hand: '<path d="M8.5 12.5V6.5a1.5 1.5 0 0 1 3 0v4.5M11.5 11V5a1.5 1.5 0 0 1 3 0v6M14.5 11V7a1.5 1.5 0 0 1 3 0v6.5c0 4-2.4 7-6 7-2.7 0-4-1.3-5.4-3.6l-1.7-2.8a1.5 1.5 0 0 1 2.6-1.5l1.5 2.4"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.3 2.4 3.5 5.2 3.5 8.5s-1.2 6.1-3.5 8.5c-2.3-2.4-3.5-5.2-3.5-8.5s1.2-6.1 3.5-8.5z"/>',
    app: '<rect x="4" y="4" width="7" height="7" rx="1.6"/><rect x="13" y="4" width="7" height="7" rx="1.6"/><rect x="4" y="13" width="7" height="7" rx="1.6"/><rect x="13" y="13" width="7" height="7" rx="1.6"/>',
    calendar: '<rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 10h16M9 3v4M15 3v4"/>',
    sun: '<circle cx="12" cy="12" r="3.8"/><path d="M12 2.5v2M12 19.5v2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M2.5 12h2M19.5 12h2M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
    moon: '<path d="M19.5 14.5A7.8 7.8 0 0 1 9.5 4.5a7.8 7.8 0 1 0 10 10z"/>',
    lang: '<path d="M4 5.5h8M8 3.5v2M10.5 5.5c-.6 3.4-2.8 6.2-6 7.8M6.3 8.8c1.3 1.9 3 3.3 4.9 4.1M13 20.5l4-9 4 9M14.4 17.5h5.2"/>',
    back: '<path d="M19 12H5.5M11 6l-6 6 6 6"/>',
    play: '<path d="M8 5.5l10.5 6.5L8 18.5z"/>',
    // 議事録（Issue #12）：一時停止・録音中（音の波。丸の印は使わない）・話者・左右 2 列・一覧
    pause: '<path d="M9 6v12M15 6v12"/>',
    rec: '<path d="M4 12h1.5M8 9v6M12 5.5v13M16 8v8M20 12h-1.5"/>',
    user: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5a7 7 0 0 1 14 0"/>',
    columns: '<rect x="3.5" y="5" width="17" height="14" rx="2.2"/><path d="M12 5v14"/>',
    list: '<path d="M8.5 7h11M8.5 12h11M8.5 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01"/>',
    replay: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v4h4"/>',
    phone: '<path d="M5.5 4h3.3l1.7 4.4-2.2 1.4a10.5 10.5 0 0 0 5.9 5.9l1.4-2.2 4.4 1.7v3.3a2 2 0 0 1-2 2A15.5 15.5 0 0 1 3.5 6a2 2 0 0 1 2-2z"/>',
    plug: '<path d="M9 7.5V3.5M15 7.5V3.5M7 7.5h10v3.5a5 5 0 0 1-10 0zM12 16v4.5"/>',
    shield: '<path d="M12 3.5l7.5 2.8V12c0 4.3-3.2 7.6-7.5 8.5-4.3-.9-7.5-4.2-7.5-8.5V6.3z"/>',
    key: '<circle cx="8" cy="15.5" r="3.8"/><path d="M10.8 12.7l8.7-8.7M16 7.2l2.8 2.8"/>',
    sound: '<path d="M4.5 9.5h3.5l5-4v13l-5-4H4.5z"/><path d="M16.5 9a4 4 0 0 1 0 6M19 6.5a7.5 7.5 0 0 1 0 11"/>',
    check: '<path d="M5.5 12.5l4.2 4.2 8.8-9.4"/>',
    doc: '<path d="M7 3.5h7l4.5 4.5v12.5H7z"/><path d="M14 3.5V8h4.5"/>',
    search: '<circle cx="11" cy="11" r="6"/><path d="M19.5 19.5l-4-4"/>',
    lock: '<rect x="6" y="11" width="12" height="9" rx="2.2"/><path d="M9 11V8.5a3 3 0 0 1 6 0V11"/>',
    door: '<path d="M6 20.5V4.5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v16M4 20.5h16M14.5 12h.01"/>',
    star: '<path d="M12 3.8l2.4 5 5.4.6-4 3.7 1.1 5.4L12 15.8l-4.9 2.7 1.1-5.4-4-3.7 5.4-.6z"/>',
    // コンテンツの窓（E）から上げた物
    "pin-on": '<path class="fill" d="M9.5 4h5l-.8 5.5L17 13H7l3.3-3.5z"/><path d="M12 13v7"/>',
    restore: '<rect x="4.5" y="8.5" width="11" height="11" rx="1.6"/><path d="M8.5 8.5V6a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 19.5 6v8a1.5 1.5 0 0 1-1.5 1.5h-2.5"/>',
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
    // 設定・オンボーディング（F）から上げた物
    alert: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.8v5M12 16.2h.01"/>',
    trash: '<path d="M5 7h14M10 4h4M7 7l.8 12.2a1.5 1.5 0 0 0 1.5 1.3h5.4a1.5 1.5 0 0 0 1.5-1.3L17 7M10.3 11v6M13.7 11v6"/>',
    edit: '<path d="M14.5 5.5l4 4L9 19H5v-4z"/><path d="M12.5 7.5l4 4"/>',
    spin: '<path d="M12 4a8 8 0 1 1-8 8"/>',
    grip: '<path stroke-width="2.6" d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/>',
    gauge: '<path d="M4.5 16.5a8 8 0 1 1 15 0"/><path d="M12 13l3.5-3.5"/>',
    paste: '<rect x="5.5" y="5" width="13" height="16" rx="2"/><rect x="9" y="3" width="6" height="4" rx="1"/>',
    external: '<path d="M14 5h5v5M19 5l-8 8M18 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4"/>',
    download: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19h14"/>',
    // 更新（モック mockups/update/update.src.html の u-*）
    "u-up": '<circle cx="12" cy="12" r="8.5"/><path d="M12 16V8.5M8.5 11.8 12 8.3l3.5 3.5"/>',
    "u-clock": '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    "u-alert": '<path d="M12 4.2 20.8 19.5H3.2z"/><path d="M12 10v4.2M12 17h.01"/>',
    "u-spin": '<circle cx="12" cy="12" r="8" opacity=".28"/><path d="M12 4a8 8 0 0 1 8 8"/>',
  };
  function sprite() {
    if (document.getElementById("albireo-icons")) return;
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.id = "albireo-icons"; s.setAttribute("aria-hidden", "true"); s.style.display = "none";
    s.innerHTML = Object.entries(ICONS).map(([k, v]) => `<symbol id="i-${k}" viewBox="0 0 24 24">${v}</symbol>`).join("");
    document.body.prepend(s);
  }
  const icon = (name, size = "") => `<svg class="ico ${size}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

  // ---------- 音（小さく。Q-05：既定で鳴らす） ----------
  let ac = null;
  let soundOn = localStorage.getItem("albireo.sound") !== "0";
  function audio() {
    if (!ac) { try { ac = new AudioContext(); } catch { return null; } }
    if (ac.state === "suspended") ac.resume();
    return ac;
  }
  function tone(c, f, t0, d, g = .04, type = "sine") {
    const o = c.createOscillator(), v = c.createGain();
    o.type = type; o.frequency.value = f;
    const t = c.currentTime + t0;
    v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(g, t + .008); v.gain.exponentialRampToValueAtTime(.0001, t + d);
    o.connect(v).connect(c.destination); o.start(t); o.stop(t + d + .02);
  }
  const SFX = {
    on: [[659, 0, .2], [988, .07, .32]],
    off: [[784, 0, .18], [494, .08, .34]],
    send: [[880, 0, .1, .03]],
    tick: [[1318, 0, .05, .012]],
    listen: [[1046, 0, .09, .02]],
    emerge: [[523, 0, .42, .025, "triangle"], [784, .05, .46, .022], [1175, .11, .5, .014]],
    close: [[880, 0, .16, .02], [587, .06, .3, .022]],
    borrow: [[587, 0, .14, .03], [587, .18, .14, .03]],
    done: [[659, 0, .2, .03], [880, .08, .22, .028], [1318, .16, .4, .018]],
  };
  function sfx(name) {
    if (!soundOn || !SFX[name]) return;
    const c = audio(); if (!c) return;
    for (const [f, t0, d, g, type] of SFX[name]) tone(c, f, t0, d, g, type);
  }
  function setSound(on) { soundOn = on; localStorage.setItem("albireo.sound", on ? "1" : "0"); }

  // ---------- 触ったときの反応（ホバー・押す・焦点） ----------
  const disabled = (el) => el.getAttribute("aria-disabled") === "true" || el.disabled;
  function bind(el, opts = {}) {
    if (el.__albBound) return; el.__albBound = true;
    const scale = opts.scale ?? num(el.dataset.pressScale || "--press-btn");
    const lift = opts.lift ?? el.hasAttribute("data-lift");
    hover(el, () => {
      if (disabled(el)) return;
      fade(el, { "--h": 1 }, "--dur-fast");
      if (lift) move(el, { y: num("--sz-lift") }, "move");
      return () => { fade(el, { "--h": 0 }, "--dur-base"); if (lift) move(el, { y: 0 }, "move"); };
    });
    press(el, () => {
      if (disabled(el)) return;
      fade(el, { "--p": 1 }, "--dur-fast");
      if (!reduce) move(el, { scale }, "press");
      hideTip();
      return () => { fade(el, { "--p": 0 }, "--dur-base"); move(el, { scale: 1 }, "press"); };
    });
    el.addEventListener("focus", () => { if (el.matches(":focus-visible")) fade(el, { "--f": 1 }, "--dur-fast"); });
    el.addEventListener("blur", () => fade(el, { "--f": 0 }, "--dur-fade"));
  }
  /** 入力欄：ホバーで少し明るく、焦点では（マウスで入っても）輪を出す */
  function bindField(el) {
    if (el.__albBound) return; el.__albBound = true;
    hover(el, () => { fade(el, { "--h": 1 }, "--dur-fast"); return () => fade(el, { "--h": 0 }, "--dur-base"); });
    el.addEventListener("focus", () => fade(el, { "--f": 1 }, "--dur-fast"));
    el.addEventListener("blur", () => fade(el, { "--f": 0 }, "--dur-fade"));
  }

  // ---------- ツールチップ（1 つを使い回す。続けて触ると待たずに滑って移る） ----------
  let tip = null, tipTimer = 0, tipOwner = null, tipShown = false, tipHideTimer = 0;
  function ensureTip() {
    if (tip) return tip;
    tip = document.createElement("div"); tip.className = "ui-tip"; tip.setAttribute("role", "tooltip"); tip.id = "albireo-tip";
    document.body.append(tip); return tip;
  }
  function placeTip(el) {
    const r = el.getBoundingClientRect(), t = tip.getBoundingClientRect(), g = num("--sp-2");
    const side = el.dataset.tipSide || "top";
    let x = r.left + r.width / 2 - t.width / 2, y = r.top - t.height - g;
    if (side === "bottom") y = r.bottom + g;
    if (side === "left") { x = r.left - t.width - g; y = r.top + r.height / 2 - t.height / 2; }
    if (side === "right") { x = r.right + g; y = r.top + r.height / 2 - t.height / 2; }
    x = Math.max(g, Math.min(innerWidth - t.width - g, x));
    y = Math.max(g, Math.min(innerHeight - t.height - g, y));
    return { x, y, side };
  }
  function showTip(el, now = false) {
    ensureTip(); clearTimeout(tipTimer); clearTimeout(tipHideTimer);
    const go = () => {
      const label = el.getAttribute("aria-label"); if (!label) return;
      const k = el.dataset.kbd ? window.Albireo.i18n?.t(el.dataset.kbd) : "";
      tip.innerHTML = ""; tip.append(label);
      if (k) { const kb = document.createElement("kbd"); kb.textContent = k; tip.append(kb); }
      const { x, y, side } = placeTip(el);
      if (tipShown) { move(tip, { x, y, opacity: 1 }, "move"); }
      else {
        const d = num("--sz-rise") * (side === "bottom" ? -1 : 1);
        tip.style.opacity = "0";
        move(tip, { x: [x, x], y: [y + (reduce ? 0 : d), y], opacity: [0, 1] }, "pop");
      }
      tipShown = true; tipOwner = el; el.setAttribute("aria-describedby", tip.id);
    };
    if (tipShown || now) go(); else tipTimer = setTimeout(go, sec("--dur-tip") * 1000);
  }
  function hideTip() {
    clearTimeout(tipTimer); if (!tip || !tipShown) return;
    tipOwner?.removeAttribute("aria-describedby"); tipOwner = null;
    tipHideTimer = setTimeout(() => { tipShown = false; fade(tip, { opacity: 0 }, "--dur-fast"); }, sec("--dur-fast") * 1000);
  }
  function bindTip(el) {
    if (el.__albTip) return; el.__albTip = true;
    hover(el, () => { showTip(el); return () => hideTip(); });
    el.addEventListener("focus", () => { if (el.matches(":focus-visible")) showTip(el, true); });
    el.addEventListener("blur", hideTip);
  }

  // ---------- Presence（出る・消える） ----------
  const exits = new WeakMap();
  function show(el, { y = num("--sz-rise"), scale = .96, kind = "pop" } = {}) {
    exits.delete(el);
    el.hidden = false;
    el.style.opacity = "0";
    return move(el, { opacity: [0, 1], y: [y, 0], scale: [scale, 1] }, kind, "--dur-base");
  }
  function hide(el, { y = num("--sz-rise"), scale = .96, kind = "pop" } = {}) {
    const a = move(el, { opacity: 0, y, scale }, kind, "--dur-fade");
    exits.set(el, a);
    return a.then(() => { if (exits.get(el) === a) el.hidden = true; });
  }
  /** 押した瞬間のふくらみ（Bulge） */
  function bulge(el, amt = 1.1) {
    if (reduce) return Promise.resolve();
    return move(el, { scale: amt }, "press").then(() => move(el, { scale: 1 }, "pop"));
  }
  /** アイコンの入れ替え（Swap）。中に .swap を 2 つ重ねる */
  function swapIcon(btn, name) {
    const cur = btn.querySelector(".swap:not([data-out])");
    const nx = document.createElement("span"); nx.className = "swap"; nx.innerHTML = icon(name, btn.dataset.size === "sm" ? "sm" : "");
    btn.append(nx);
    if (cur) { cur.dataset.out = ""; move(cur, { opacity: 0, scale: .5, rotate: -30 }, "press", "--dur-fast").then(() => cur.remove()); }
    nx.style.opacity = "0";
    return move(nx, { opacity: [0, 1], scale: [.5, 1], rotate: [30, 0] }, "pop", "--dur-fade");
  }

  // ---------- Shine（光の縁を回す。色は --gl を下げて替えて上げる） ----------
  function shine(el) {
    let spin = null;
    // 速さを変えても角度を飛ばさない（今の角度から 1 周を繰り返す）
    const start = (speed = 1) => {
      spin?.stop(); if (reduce) return;
      const a0 = (parseFloat(el.style.getPropertyValue("--ga")) || 0) % 360;
      spin = animate(el, { "--ga": [a0, a0 + 360] }, { duration: sec("--dur-orbit") / speed, repeat: Infinity, ease: "linear" });
    };
    start();
    let current = "";
    return {
      speed: start,
      async set({ color, hi, gl, gp }) {
        if (color && color !== current) {
          if (current) await fade(el, { "--gl": 0 }, "--dur-fast");
          el.style.setProperty("--shine-c", `var(${color})`); el.style.setProperty("--shine-hi", `var(${hi || color})`); current = color;
        }
        const kf = {};
        if (gl !== undefined) kf["--gl"] = gl;
        if (gp !== undefined) kf["--gp"] = gp;
        if (Object.keys(kf).length) return fade(el, kf, "--dur-slow");
      },
      stop() { spin?.stop(); },
    };
  }

  // ---------- Segmented・Switch・Meter ----------
  function segmented(el, onPick) {
    if (el.__albSeg) return el.__albSeg;
    let ind = el.querySelector(".ind");
    if (!ind) { ind = document.createElement("span"); ind.className = "ind"; el.prepend(ind); }
    const btns = [...el.querySelectorAll("button")];
    const place = (b, instant) => {
      const kf = { x: b.offsetLeft, width: b.offsetWidth };
      if (instant) animate(ind, kf, { duration: 0 }).complete(); else move(ind, kf, "slide");
    };
    btns.forEach((b) => { bind(b, { scale: num("--press-chip") }); b.addEventListener("click", () => pick(b.dataset.v)); });
    function pick(v, instant = false) {
      const b = btns.find((x) => x.dataset.v === v); if (!b) return;
      btns.forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      place(b, instant); if (!instant) onPick?.(v);
    }
    const cur = btns.find((b) => b.getAttribute("aria-pressed") === "true") || btns[0];
    requestAnimationFrame(() => pick(cur.dataset.v, true));
    el.__albSeg = { pick };
    return el.__albSeg;
  }
  function switchEl(el, onChange) {
    if (!el.querySelector(".knob")) el.innerHTML = '<span class="knob"></span>';
    const knob = el.querySelector(".knob");
    const travel = () => num("--sz-switch-w") - num("--sz-switch-h");
    const set = (on, instant) => {
      el.setAttribute("aria-checked", String(on));
      if (instant) { el.style.setProperty("--on", on ? "1" : "0"); animate(knob, { x: on ? travel() : 0 }, { duration: 0 }).complete(); return; }
      fade(el, { "--on": on ? 1 : 0 }, "--dur-base");
      move(knob, { x: on ? travel() : 0 }, "pop");
    };
    bind(el, { scale: num("--press-chip") });
    el.addEventListener("click", () => { const on = el.getAttribute("aria-checked") !== "true"; set(on); onChange?.(on); sfx("tick"); });
    set(el.getAttribute("aria-checked") === "true", true);
    return { set };
  }
  function meter(el) {
    if (!el.children.length) el.innerHTML = "<i></i><i></i><i></i><i></i><i></i>";
    const bars = [...el.children], w = [.55, .85, 1, .8, .5];
    return (v) => bars.forEach((b, i) => { b.style.transform = `scaleY(${Math.max(.18, Math.min(1, v * w[i] * (1.1 + .25 * Math.sin(performance.now() / 90 + i * 1.7))))})`; });
  }

  // ---------- 字幕（Caption）と話す音量の真似（speak） ----------
  const segmenter = (lang) => new Intl.Segmenter(lang || window.Albireo.i18n?.lang || "ja", { granularity: "word" });
  // 句読点と空白は前の語にくっつける（行の頭に「、」が来ないように。話す間もそこで取る）
  const TAIL = /^[\s。、．，.,!?！？…」』）)]+$/;
  // かなだけの語（助詞・活用の語尾）も前の語につなぎ、日本語は文節ごとに折り返す
  const KANA = /^[ぁ-ゖー]+[\s。、．，.,!?！？…」』）)]*$/;
  const words = (text, lang) => {
    const out = [];
    for (const { segment } of segmenter(lang).segment(text)) {
      const prev = out[out.length - 1];
      const glue = prev !== undefined && (TAIL.test(segment) || (KANA.test(segment) && !/[\s。、．，.,!?！？…]$/.test(prev)));
      if (glue) out[out.length - 1] += segment; else out.push(segment);
    }
    return out;
  };
  function caption(el, text, { who = "ai", lang, live = false } = {}) {
    el.dataset.who = who; el.textContent = "";
    const ws = words(text, lang);
    const spans = ws.map((w) => { const s = document.createElement("span"); s.className = "w"; s.textContent = w; return s; });
    if (!live) { spans.forEach((s) => el.append(s)); fade(el, { opacity: [0, 1] }, "--dur-base"); }
    return {
      spans,
      light(i) { if (spans[i]) fade(spans[i], { "--on": 1 }, "--dur-base"); },
      all() { spans.forEach((s) => fade(s, { "--on": 1 }, "--dur-base")); },
      /** 聞き取りの途中：語を 1 つずつ足す */
      push(i) {
        const s = spans[i]; if (!s) return; el.append(s);
        s.style.setProperty("--on", "1");
        move(s, { opacity: [0, 1], y: [num("--sz-rise"), 0], scale: 1 }, "pop", "--dur-base");
      },
    };
  }
  function clearCaption(el) {
    const first = el.firstChild;
    return fade(el, { opacity: 0 }, "--dur-fade").then(() => {
      if (el.firstChild === first) { el.textContent = ""; el.style.opacity = ""; }
    });
  }

  /** 中で送れる欄（.ui-scroll）の印を保つ。送っている間は data-scrolling、上・下に続きがあれば data-more-up・data-more。
   *  中身が変わったとき・大きさが変わったときも見直す。返り値は見直し（update）と後始末（off） */
  function scrollArea(el) {
    el.classList.add("ui-scroll");
    let t = 0;
    const update = () => {
      el.toggleAttribute("data-more-up", el.scrollTop > 0);
      el.toggleAttribute("data-more", el.scrollTop + el.clientHeight < el.scrollHeight - 1);
    };
    const onScroll = () => {
      el.setAttribute("data-scrolling", ""); clearTimeout(t);
      t = setTimeout(() => el.removeAttribute("data-scrolling"), sec("--dur-scroll-idle") * 1000);
      update();
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(update); ro.observe(el);
    const mo = new MutationObserver(() => requestAnimationFrame(update));
    mo.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
    update();
    return { update, off() { clearTimeout(t); el.removeEventListener("scroll", onScroll); ro.disconnect(); mo.disconnect(); } };
  }

  /** 音声の再生の代わり。語ごとに音節のふくらみを作り、onLevel(0〜1) と onWord(i) を呼ぶ */
  function speak(text, { lang, onLevel, onWord, rate = 1 } = {}) {
    const ws = words(text, lang);
    const ja = /[぀-ヿ一-鿿]/.test(text);
    const per = (ja ? .118 : .058) / rate;
    let t = 0;
    const plan = ws.map((w) => {
      const core = [...w.replace(/[\s。、．，.,!?！？…「」『』（）()]+/g, "")];
      const pz = (/[。.!?！？]\s*$/.test(w) ? .32 : /[、，,]\s*$/.test(w) ? .16 : 0) / rate;   // 語の後の間
      const d = core.length ? Math.max(.09, core.length * per) : .05;
      const syl = Math.max(1, Math.round(ja ? core.length : core.length / 2.6));
      const s = { start: t, d, pz, syl }; t += d + pz; return s;
    });
    const total = t;
    let raf = 0, t0 = performance.now(), last = -1, stopped = false;
    let resolve; const done = new Promise((r) => (resolve = r));
    const tick = () => {
      if (stopped) return;
      const el = (performance.now() - t0) / 1000;
      if (el >= total) { onLevel?.(0); if (last < ws.length - 1) onWord?.(ws.length - 1); resolve(); return; }
      let i = plan.findIndex((p) => el >= p.start && el < p.start + p.d + p.pz);
      if (i < 0) i = ws.length - 1;
      if (i !== last) { for (let k = last + 1; k <= i; k++) onWord?.(k); last = i; }
      const p = plan[i];
      let lv = 0;
      if (el - p.start < p.d) {
        const ph = ((el - p.start) / p.d) * p.syl;
        const env = Math.pow(Math.sin(Math.PI * (ph % 1)), 1.4);
        lv = .22 + .78 * env * (.72 + .28 * Math.sin(el * 37 + i));
      }
      onLevel?.(lv);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return { done, total, stop() { stopped = true; cancelAnimationFrame(raf); onLevel?.(0); resolve(); } };
  }

  // ---------- 音の線（Wave）：キャラの後ろの細い線。話す＝トパーズ、聞く＝サファイア ----------
  function wave(canvas) {
    const ctx = canvas.getContext("2d");
    let level = 0, target = 0, tone = "ai", mix = 0, alive = true, raf = 0;
    const col = () => ({ ai: cs().getPropertyValue("--c-ai").trim(), human: cs().getPropertyValue("--c-human").trim(), idle: cs().getPropertyValue("--c-ink-4").trim() });
    let c = col();
    new MutationObserver(() => { c = col(); }).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    const draw = (now) => {
      raf = 0;
      if (!alive) return;
      const w = canvas.clientWidth, h = canvas.clientHeight;
      // パネルを閉じている間（大きさが 0）・隠している間は描かず、次に resume() が呼ばれるまで止める
      if (!w || !h || (canvas.checkVisibility && !canvas.checkVisibility({ visibilityPropertyCheck: true }))) return;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
      level += (target - level) * (target > level ? .35 : .08);
      mix += ((target > .02 ? 1 : 0) - mix) * .06;
      const t = now / 1000, mid = h / 2;
      const draws = [[1, .9], [.55, .35], [-.4, .22]];
      for (const [k, a] of draws) {
        ctx.beginPath();
        for (let x = 0; x <= w; x += 3) {
          const u = x / w, env = Math.pow(Math.sin(Math.PI * u), 2.2);
          const y = mid + env * (Math.sin(u * 22 * k + t * 5.2 * k) * (2 + level * h * .32) + Math.sin(u * 7 - t * 1.3) * 1.5) * Math.sign(k || 1);
          x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        ctx.strokeStyle = mix > .02 ? (tone === "human" ? c.human : c.ai) : c.idle;
        ctx.globalAlpha = a * (.25 + .75 * mix) * (reduce ? .6 : 1);
        ctx.lineWidth = k === 1 ? 1.2 : 1;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(draw);
    };
    const resume = () => { if (alive && !raf) raf = requestAnimationFrame(draw); };
    // 隠れて止まった後、大きさが戻ったら（パネルが開いたら）自分で再開する
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => { if (canvas.clientWidth && canvas.clientHeight) resume(); }) : null;
    ro?.observe(canvas);
    resume();
    return {
      set(v, who = "ai") { target = clamp01(v); if (v > .02) tone = who; },
      resume,
      destroy() { alive = false; cancelAnimationFrame(raf); raf = 0; ro?.disconnect(); },
    };
  }

  // ---------- 位置：拡大・縮小された入れ物の中でも、入れ物の px で返す ----------
  const scaleOf = (el) => { const r = el?.getBoundingClientRect(); return r && el.offsetWidth ? r.width / el.offsetWidth : 1; };
  /** el の枠を、base の左上からの base の中の px で */
  function rel(el, base) {
    const k = scaleOf(base) || 1, b = base.getBoundingClientRect(), r = el.getBoundingClientRect();
    return { x: (r.left - b.left) / k, y: (r.top - b.top) / k, w: r.width / k, h: r.height / k };
  }

  // ---------- Emerge / Retract：キャラ（か星）から窓が出る・戻る ----------
  function geom(win, from) {
    const k = scaleOf(win.offsetParent) || 1;
    const wr = win.getBoundingClientRect(), fr = from.getBoundingClientRect();
    const f = { x: fr.left + fr.width / 2, y: fr.top + fr.height / 2 };
    const w = { x: wr.left + wr.width / 2, y: wr.top + wr.height / 2 };
    const len = Math.hypot(w.x - f.x, w.y - f.y) || 1;
    let nx = -(w.y - f.y) / len, ny = (w.x - f.x) / len;
    if (ny > 0) { nx = -nx; ny = -ny; }           // 上へふくらむ弧にする
    const bend = len * .24;
    const c = { x: (f.x + w.x) / 2 + nx * bend, y: (f.y + w.y) / 2 + ny * bend };
    const s0 = Math.min(fr.width, fr.height) * .42;
    return { wr, f, w, c, s0, k };
  }
  function flight(win, g, p) {
    const u = 1 - p;
    const x = u * u * g.f.x + 2 * u * p * g.c.x + p * p * g.w.x;
    const y = u * u * g.f.y + 2 * u * p * g.c.y + p * p * g.w.y;
    const ps = Math.max(0, p);
    const grow = ps < 1 ? Math.pow(ps, 1.6) : ps;            // 大きさは位置より少し遅れて開く
    const sx = Math.max(.02, lerp(g.s0 / g.wr.width, 1, grow)), sy = Math.max(.02, lerp(g.s0 / g.wr.height, 1, grow));
    const r = lerp(g.s0 / 2, num("--r-win"), clamp01(grow));
    win.style.transform = `translate(${(x - g.w.x) / g.k}px, ${(y - g.w.y) / g.k}px) scale(${sx}, ${sy})`;
    win.style.borderRadius = `${r / g.k / sx}px / ${r / g.k / sy}px`;
    win.style.opacity = String(clamp01(p * 4));
  }
  function emerge(win, from, { sound = true } = {}) {
    const items = [...win.querySelectorAll("[data-stagger]")];
    win.hidden = false;
    items.forEach((it) => { it.style.opacity = "0"; });
    if (sound) sfx("emerge");
    const revealItems = () => animate(items, reduce ? { opacity: 1 } : { opacity: [0, 1], y: [num("--sz-rise"), 0] },
      reduce ? { ...time("--dur-base"), delay: stagger(sec("--dur-stagger")) } : { ...spring("pop"), opacity: time("--dur-base"), delay: stagger(sec("--dur-stagger")) });
    if (reduce) { win.style.opacity = "0"; fade(win, { opacity: 1 }, "--dur-base"); revealItems(); return Promise.resolve(); }
    const g = geom(win, from);
    bulge(from, 1.08);
    win.style.transformOrigin = "50% 50%";
    win.style.setProperty("--glow", "1");
    const st = { p: 0 }; let revealed = false;
    flight(win, g, 0);
    return animate(st, { p: 1 }, {
      ...spring("emerge"),
      onUpdate: () => { flight(win, g, st.p); if (!revealed && st.p > .62) { revealed = true; revealItems(); } },
    }).then(() => {
      win.style.transform = ""; win.style.borderRadius = ""; win.style.opacity = "";
      fade(win, { "--glow": 0 }, "--dur-slow");
    });
  }
  function retract(win, to, { sound = true } = {}) {
    const items = [...win.querySelectorAll("[data-stagger]")];
    if (sound) sfx("close");
    fade(items, { opacity: 0 }, "--dur-fast");
    if (reduce) return fade(win, { opacity: 0 }, "--dur-base").then(() => { win.hidden = true; win.style.opacity = ""; });
    const g = geom(win, to);
    win.style.setProperty("--glow", "1");
    const st = { p: 1 };
    return animate(st, { p: 0 }, { ...spring("glide"), onUpdate: () => flight(win, g, st.p) }).then(() => {
      win.hidden = true; win.style.transform = ""; win.style.borderRadius = ""; win.style.opacity = ""; win.style.setProperty("--glow", "0");
      items.forEach((it) => { it.style.opacity = ""; it.style.transform = ""; });
      bulge(to, 1.12);
    });
  }

  // ---------- Spotlight（光の枠を目標へ）と AI のカーソル ----------
  function spot(el, rect, { kind = "move" } = {}) {
    const first = getComputedStyle(el).opacity === "0";
    if (first || reduce) animate(el, { x: rect.x, y: rect.y, width: rect.w, height: rect.h }, { duration: 0 }).complete();
    if (first) return fade(el, { opacity: 1 }, "--dur-base");
    return move(el, { x: rect.x, y: rect.y, width: rect.w, height: rect.h, opacity: 1 }, kind);
  }
  function unspot(el) { return fade(el, { opacity: 0 }, "--dur-base"); }
  function ghostTo(el, x, y, { kind = "glide" } = {}) {
    if (getComputedStyle(el).opacity === "0") { animate(el, { x, y }, { duration: 0 }).complete(); return fade(el, { opacity: 1 }, "--dur-base"); }
    return move(el, { x, y, opacity: 1 }, kind);
  }
  function ghostClick(el) {
    const ring = el.querySelector(".c-ring"), body = el.querySelector("svg");
    sfx("tick");
    if (ring) { animate(ring, reduce ? { opacity: [1, 0] } : { opacity: [1, 0], scale: [.4, 1.8] }, { ...time("--dur-slow"), opacity: time("--dur-slow") }); }
    if (body && !reduce) return move(body, { scale: .82 }, "press").then(() => move(body, { scale: 1 }, "pop"));
    return Promise.resolve();
  }
  const ghostSVG = () => `<svg viewBox="0 0 22 22"><circle class="c-ring" cx="4" cy="3" r="9"/><path class="c-fill" d="M3 2.2l14.6 7.4-6.3 2.1-2.2 6.4z"/></svg>`;

  // ---------- テーマ ----------
  function initTheme() {
    const t = params.get("theme") || localStorage.getItem("albireo.theme") || "dark";
    root.dataset.theme = t === "light" ? "light" : "dark";
  }
  function setTheme(t) {
    localStorage.setItem("albireo.theme", t);
    const go = () => { root.dataset.theme = t; };
    if (document.startViewTransition && !reduce) document.startViewTransition(go); else go();
    dispatchEvent(new CustomEvent("albireo:theme", { detail: t }));
  }

  // ---------- まとめて付ける ----------
  function mount(scope = document) {
    sprite();
    scope.querySelectorAll("[data-icon]").forEach((el) => {
      if (el.__albIcon === el.dataset.icon) return;
      el.__albIcon = el.dataset.icon;
      const sz = el.dataset.iconSize || (el.dataset.size === "sm" ? "sm" : "");
      if (el.classList.contains("ui-btn")) el.innerHTML = `<span class="swap">${icon(el.dataset.icon, sz)}</span>`;
      else el.innerHTML = icon(el.dataset.icon, sz);
    });
    window.Albireo.i18n?.apply(scope);
    scope.querySelectorAll(".ui-btn, [data-press]").forEach((el) => bind(el));
    scope.querySelectorAll(".ui-field").forEach(bindField);
    scope.querySelectorAll("[data-tip]").forEach(bindTip);
  }

  // ---------- モックの道具（製品ではない） ----------
  function mockBar({ title, home, states = [], current, onState, extras = [] }) {
    // 目次の行き先は <link rel="index"> から読む（書き出しでファイルの名前が変わっても追いつく）
    home = home || document.querySelector('link[rel="index"]')?.getAttribute("href") || "../index.html";
    const shot = params.get("shot") === "1";
    if (shot) { document.body.classList.add("shot"); return null; }
    document.body.classList.add("has-mockbar");
    const bar = document.createElement("div");
    bar.className = "mockbar"; bar.dataset.mock = "";
    bar.innerHTML = `<a class="home" href="${home}">${icon("back", "sm")}<span>目次</span></a><span class="ttl"></span>
      ${states.length ? `<div class="ui-seg st">${states.map((s) => `<button type="button" data-v="${s.v}" aria-pressed="${s.v === current}">${s.label}</button>`).join("")}</div>` : ""}
      <span class="gap"></span><span class="ex"></span>
      <div class="ui-seg lg"><button type="button" data-v="ja" aria-pressed="${window.Albireo.i18n?.lang === "ja"}">ja</button><button type="button" data-v="en" aria-pressed="${window.Albireo.i18n?.lang === "en"}">en</button></div>
      <button class="ui-btn th" type="button" aria-label="ライト/ダーク" data-tip data-tip-side="bottom"></button>`;
    bar.querySelector(".ttl").textContent = title;
    document.body.append(bar);
    const ex = bar.querySelector(".ex");
    for (const e of extras) {
      const b = document.createElement("button"); b.type = "button"; b.className = "ui-btn"; b.dataset.icon = e.icon;
      b.setAttribute("aria-label", e.label); b.dataset.tip = ""; b.dataset.tipSide = "bottom"; b.addEventListener("click", e.onClick); ex.append(b);
    }
    const th = bar.querySelector(".th");
    const setThIcon = () => { th.dataset.icon = root.dataset.theme === "light" ? "moon" : "sun"; mount(bar); };
    setThIcon();
    th.addEventListener("click", () => { setTheme(root.dataset.theme === "light" ? "dark" : "light"); setThIcon(); swapIcon(th, th.dataset.icon); });
    mount(bar);
    let stSeg = null;
    if (states.length) stSeg = segmented(bar.querySelector(".st"), (v) => {
      // file:// では URL を書き換えられないことがある。書き換えは見た目の都合なので、できなくても状態は進める
      try { const u = new URL(location.href); u.searchParams.set("state", v); history.replaceState(null, "", u); } catch { /* file:// */ }
      onState?.(v);
    });
    segmented(bar.querySelector(".lg"), (v) => window.Albireo.i18n?.setLang(v));
    return { bar, pickState: (v) => stSeg?.pick(v, true) };
  }

  initTheme();
  window.Albireo = Object.assign(window.Albireo || {}, {
    ui: {
      params, get reduce() { return reduce; }, set reduce(on) { reduce = systemReduce || on; }, num, sec, spring, time, move, fade, icon, sprite, mount, bind, bindTip, showTip, hideTip,
      show, hide, bulge, swapIcon, shine, segmented, switchEl, meter, caption, clearCaption, scrollArea, speak, words, wave,
      emerge, retract, rel, spot, unspot, ghostTo, ghostClick, ghostSVG, sfx, setSound, get soundOn() { return soundOn; },
      setTheme, mockBar, clamp01, lerp, animate, stagger,
    },
  });
})();
