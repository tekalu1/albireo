// 設定の画面（S-05）。持ち主：単位 F。モックの最終版（mockups/settings/ 12/17 3:39）の動きを写し、中身を本物の IPC に替えた。
// 開き方は案 A：角の星 → パネル → 設定のボタン（A が win:open('settings') を呼ぶ）。この窓はパネルの左に置く（src/main/settings/windows.ts）。
// 最初の画面は 5 つの節：通話・接続先・操作の権限・秘密情報・キャラ（名前。既定 Albireo）。
// - 接続先は API キーだけ。キーは secrets:test で確かめ、通ったら secrets:set で保存（safeStorage）。値は画面・ログに残さない。
// - 振り分けは 4 つのタブ（軽い仕事・ふつうの仕事・重い仕事・PC 操作）。PC 操作は固定。候補はドラッグか ↑↓ で並べ替える。
// - 2 文字の印・状態の行・伏せたキー・色の丸・言葉（pt.*）はオンボーディングと共通（foundation/setup/parts.js）。
// - ?state=… は画面写しの状態（見本のデータ。保存しない）。
// 秒・px は書かない（tokens.css・tokens.settings.css から読む。tools/lint-ui.py）。
import { previewVoice, testSpeaker } from "../voice/preview";
import { addIcons, PROV, CONNS, modelOf as connModel, AGENT_NAME, AGENT_CONNS, profileOf, pairOf, mark, stat, mask, stl, useBar, looks, wireLooks, spin, verifyKey, verifySaved, savedKey, prefs, wirePrefs, applyTheme, fmt as f, esc } from "../foundation/setup/parts.js";
import { defaultFireworks, fireworksDisplay, fireworksIssue } from "@shared/agent";

const A = window.Albireo, ui = A.ui, I = A.i18n, api = window.albireo;
const t = (k) => I.t(k);
const $ = (id) => document.getElementById(id);
const q = (s, r = document) => r.querySelector(s);
const qa = (s, r = document) => [...r.querySelectorAll(s)];
const wait = (name, k = 1) => new Promise((r) => setTimeout(r, ui.sec(name) * 1000 * k));
const ic = (n, s = "") => ui.icon(n, s);
const STATE = ui.params.get("state");
const SHOT = !!STATE;   // 画面写し（見本のデータ。保存しない・IPC に書かない）
const UP_STATE = ui.params.get("up");   // 画面写しの「アップデート」の行の状態（?state=root&up=downloading など）

addIcons();

// ---------- 決まった値 ----------
const FITS = { light: ["reply", "cal"], normal: ["browser", "search"], heavy: ["long", "code", "doc"] };
const TIERS = ["light", "normal", "heavy"];   // 並べ替えられる段
const TABS = [...TIERS, "pc"];                // PC 操作は固定
const VOICES = ["soft", "calm", "crisp"];
const CONN_SECRETS = new Set(CONNS.map((c) => PROV[c].secret));
const LOGIN = "login:";

let S, base = null;   // base：最後に読んだ・書いた設定（節ごとに重ねて書く）
function blank() {
  return {
    view: "root", nav: 0, speech: null,
    os: "win", gpu: true,
    call: { mic: "", spk: "", speed: "mid", barge: true, stt: "cohere" },
    devs: { mic: [], spk: [] },
    keys: Object.fromEntries(CONNS.map((c) => [c, { st: "unset", tail: "", ms: null }])),
    keyForm: null, keyErr: null, failOn: null,
    usage: null, skipAt: 85,   // usage：キーごとの週の使用率（%）。B から届くまでは出さない
    tiers: { light: [{ a: "cc", c: "fw" }], normal: [{ a: "cc", c: "fw" }], heavy: [{ a: "cc", c: "fw" }] },
    tier: "normal", addOpen: false, add: { a: "cx", c: "oa" },
    perm: { ax: true, screen: true, mic: true, mouse: true },
    secrets: [], logins: [],
    secForm: null, delArm: null,
    prof: { name: "Albireo", voice: "soft", persona: "polite", note: "", size: "m", look: "gold" },
  };
}
// 画面写しの見本（オンボーディングの見本と同じ値）
function fixture() {
  const s = blank();
  Object.assign(s.keys.fw, { st: "ok", tail: "Q7k2", ms: 380 });
  Object.assign(s.keys.an, { st: "ok", tail: "m4Xa", ms: 610 });
  Object.assign(s.keys.or, { st: "ok", tail: "9dLe", ms: 540 });
  s.call = { mic: "builtin", spk: "builtin", speed: "mid", barge: true, stt: "cohere" };
  s.devs = { mic: ["builtin", "headset", "usb"].map((v) => ({ v, key: "st.mic." + v })), spk: ["builtin", "headset"].map((v) => ({ v, key: "st.spk." + v })) };
  s.usage = { fw: 18, an: 42, or: 12, oa: 0 };
  s.tiers = {
    light: [{ a: "cc", c: "fw" }, { a: "cc", c: "an" }],
    normal: [{ a: "cc", c: "fw" }, { a: "cc", c: "an" }, { a: "oc", c: "or" }],
    heavy: [{ a: "cc", c: "an" }, { a: "oc", c: "or" }, { a: "cc", c: "fw" }],
  };
  s.perm = { ax: true, screen: false, mic: false, mouse: true };
  s.secrets = [{ n: "BOOKING_API_KEY", tail: "7fQa" }, { n: "MAIL_TOKEN", tail: "02Lm" }];
  s.logins = [{ site: "rooms.example.com", user: "user@example.com" }];
  return s;
}
S = blank();
// アップデートの状態（update:state。画面写しでは見本）。upChecking は「確認」を押して返事を待っている間
let up = null, upChecking = false;
const nm = () => S.prof.name.trim() || "Albireo";
let claudeInstalled = true;
const fw = () => fireworksDisplay(defaultFireworks(base?.agents ?? []), claudeInstalled, A.i18n.lang);
const connName = (c) => c === "fw" ? fw().provider : PROV[c].prov;
const modelOf = (c) => c === "fw" ? fw().modelName : connModel(c);
const agName = (c) => c.c === "fw" ? fw().label : `${AGENT_NAME[c.a]} · ${connName(c.c)}`;
const allCands = () => TIERS.flatMap((k) => S.tiers[k]);
const devLabel = (kind, v) => {
  const d = S.devs[kind].find((x) => x.v === v);
  return d ? (d.key ? t(d.key) : d.label) : t("st.dev.def");
};
// 候補ごとの札：キーが使えない／未設定／使用率がしきい値以上→飛ばす／残りの一番上→使う
function tagsOf(list) {
  let used = false;
  return list.map((c) => {
    const k = S.keys[c.c];
    if (k.st === "failed") return "fail";
    if (k.st === "unset") return "unset";
    if (S.usage && S.usage[c.c] >= S.skipAt) return "skip";
    if (!used) { used = true; return "use"; }
    return "";
  });
}
const badCount = () => new Set(allCands().filter((c) => S.keys[c.c].st === "failed" || S.keys[c.c].st === "unset").map((c) => c.a + c.c)).size;

// ---------- 保存（節ごとに重ねる。画面写しでは書かない） ----------
let saveT = 0, pending = {};
function save(patch) {
  if (SHOT || !base) return;
  Object.assign(base, patch); Object.assign(pending, patch);
  clearTimeout(saveT);
  saveT = setTimeout(async () => {
    const p = pending; pending = {};
    try { base = await api.invoke("settings:set", p); } catch { /* 次に変えたときにまた書く */ }
  }, ui.sec("--dur-fast") * 1000);
}
const saveCall = (part) => { Object.assign(S.call, part); save({ call: { ...base?.call, ...callOut() } }); };
function callOut() {
  const c = S.call;
  return { speed: c.speed, barge: c.barge, stt: c.stt === "cohere" ? "cohere-gpu" : "cohere-nano", micId: c.mic || undefined, speakerId: c.spk || undefined };
}
const saveChar = () => save({ character: { ...base?.character, ...S.prof, name: nm() } });
function saveTiers() {
  if (!base) return;
  const agents = [...(base.agents || [])];
  const tiers = {};
  for (const k of TIERS) {
    tiers[k] = S.tiers[k].map(({ a, c }) => {
      const p = profileOf(a, c);
      if (!agents.some((x) => x.id === p.id)) agents.push(p);
      return p.id;
    });
  }
  save({ agents, routing: { ...base.routing, skipAt: S.skipAt, tiers } });
}

// ---------- 小さな部品の HTML ----------
const tb = (label, attrs = "", variant = "solid", cls = "") => `<button class="ui-btn st-tbtn ${cls}" ${/type=/.test(attrs) ? "" : 'type="button"'} data-variant="${variant}" ${attrs}>${esc(label)}</button>`;
const ibtn = (icon, label, attrs = "", side = "top") => `<button class="ui-btn" type="button" data-size="sm" data-icon="${icon}" aria-label="${esc(label)}" data-tip data-tip-side="${side}" ${attrs}></button>`;
const seg = (name, opts, cur, cls = "") => `<div class="ui-seg ${cls}" data-seg="${name}" role="group">${opts.map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${v === cur}">${esc(l)}</button>`).join("")}</div>`;
const sw = (name, on, label) => `<button class="ui-switch" type="button" role="switch" data-sw="${name}" aria-checked="${on}" aria-label="${esc(label)}"></button>`;
const selBtn = (id, label, value, dis) => `<button class="st-sel" type="button" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="stMenu" data-sel="${id}" data-press data-press-scale="--press-chip" aria-label="${esc(label)}"${dis ? ' aria-disabled="true"' : ""}><span class="v">${esc(value)}</span>${ic("chev-d", "sm")}</button>`;
const item = (lb, ctl, sub = "", cls = "") => `<div class="st-item ${cls}"><span class="tx"><span class="lb">${esc(lb)}</span>${sub ? `<span class="sub">${sub}</span>` : ""}</span><span class="ctl">${ctl}</span></div>`;
const choice = (group, v, lb, cur, { sub = "", tag = "", dis = false } = {}) =>
  `<button class="st-choice" type="button" role="radio" data-ch="${group}" data-v="${v}" data-press data-press-scale="--press-row" aria-checked="${v === cur}" tabindex="${v === cur ? 0 : -1}"${dis ? ' aria-disabled="true"' : ""}>
    <span class="tx"><span class="lb"><span>${esc(lb)}</span>${tag ? `<span class="st-tag">${esc(tag)}</span>` : ""}</span>${sub ? `<span class="sub">${esc(sub)}</span>` : ""}</span><span class="ck">${ic("check")}</span></button>`;
const sec = (cap, body, attrs = "") => `<section class="st-sec" ${attrs}>${cap ? `<h3 class="st-cap">${esc(cap)}</h3>` : ""}${body}</section>`;
const group = (body, attrs = "") => `<div class="st-group" ${attrs}>${body}</div>`;
const sep = '<span class="sep" aria-hidden="true">·</span>';
const addRow = (label, act) => `<button class="st-add" type="button" data-act="${act}" data-press data-press-scale="--press-row">${ic("plus", "sm")}<span>${esc(label)}</span></button>`;

// ---------- 最初の画面（5 つの節） ----------
function sums() {
  const failed = CONNS.find((c) => S.keys[c].st === "failed");
  const n = CONNS.filter((c) => S.keys[c].st !== "unset").length;
  const conn = failed ? ["danger", f("st.sum.conn.failed", { name: connName(failed) })]
    : S.keys.fw.st === "unset" ? ["warn", f("st.sum.conn.unset", { name: connName("fw") })]
    : ["", f("st.sum.conn", { name: connName("fw"), n })];
  const permMiss = S.os === "mac" && (!S.perm.ax ? "ax" : !S.perm.screen ? "screen" : !S.perm.mic ? "mic" : null);
  const bad = badCount(), anyFail = allCands().some((c) => S.keys[c.c].st === "failed");
  const agents = new Set(allCands().map((c) => c.a + c.c)).size;
  return {
    call: ["", `${devLabel("mic", S.call.mic)} · ${t(S.call.stt === "cohere" ? "st.stt.cohere" : "st.stt.nano")}`],
    conn,
    perm: permMiss ? ["warn", t("st.sum.perm." + permMiss)] : ["", t("st.sum.perm")],
    secret: ["", f("st.sum.secret", { k: S.secrets.length, l: S.logins.length })],
    char: bad ? [anyFail ? "danger" : "warn", f("st.sum.char.bad", { n: bad })] : ["", f("st.sum.char", { n: agents, voice: t("st.voice." + S.prof.voice + ".s") })],
  };
}
const ROWS = [["call", "phone", "set.call"], ["conn", "plug", "set.conn"], ["perm", "shield", "set.perm"], ["secret", "key", "set.secret"], ["char", "star", null]];
const titleOf = (v) => (v === "root" ? t("btn.settings") : v === "char" ? nm() : t(ROWS.find((r) => r[0] === v)[2]));
function vRoot() {
  const sm = sums();
  return group(ROWS.map(([v, icon, key]) => {
    const [s, text] = sm[v];
    return `<button class="b-setrow st-row" type="button" data-go="${v}" data-press data-press-scale="--press-row" data-stagger>
      ${ic(icon)}<span class="tx"><span class="lb">${esc(key ? t(key) : nm())}</span><span class="sub"${s ? ` data-s="${s}"` : ""}>${s ? ic("alert", "sm") : ""}<span>${esc(text)}</span></span></span>${ic("chev-r", "sm")}</button>`;
  }).join("")) + group(upRow(), "data-uprow");
}

// ---------- アップデート（最初の画面のいちばん下のまとまり。モック mockups/update の upRow） ----------
// 状態は本体の update:state（1 つ）。最新・ダウンロード中・準備できた・作業のあとで再起動・再起動中・失敗・
// ダウンロードのページ（署名のない Mac）を、同じ行の言葉と操作 1 つで表す。
function fixtureUp(kind) {
  const base = { phase: "none", current: "0.4.2", version: null, percent: null, error: null, enabled: true, mode: "auto", waiting: false, restarting: false, updated: null };
  if (kind === "downloading") return { ...base, phase: "downloading", version: "0.5.0", percent: 42 };
  if (kind === "ready") return { ...base, phase: "ready", version: "0.5.0", percent: 100 };
  if (kind === "waiting") return { ...base, phase: "ready", version: "0.5.0", percent: 100, waiting: true };
  if (kind === "restarting") return { ...base, phase: "ready", version: "0.5.0", percent: 100, restarting: true };
  if (kind === "after") return { ...base, updated: "0.5.0" };
  if (kind === "error") return { ...base, phase: "error", error: "update.error.download" };
  if (kind === "page") return { ...base, phase: "available", mode: "page", version: "0.5.0" };
  return base;
}
function upRowKind() {
  if (upChecking) return "checking";
  const s = up;
  if (!s) return "current";
  if (s.restarting) return "restarting";
  if (s.waiting) return "waiting";
  if (s.phase === "downloading" || (s.phase === "available" && s.mode !== "page")) return "downloading";
  if (s.phase === "available" && s.mode === "page") return "page";
  if (s.phase === "ready") return "ready";
  if (s.phase === "error") return "error";
  return "current";
}
const ringSVG = (p) => { const c = 2 * Math.PI * 8; return `<svg viewBox="0 0 20 20"><circle class="trk" cx="10" cy="10" r="8"/><circle class="arc" cx="10" cy="10" r="8" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - p / 100)}"/></svg>`; };
function upRow() {
  const s = up, kind = upRowKind();
  const ver = s ? (s.updated ?? s.current) : "", NEW = s?.version ?? "";
  let sub = "", tail = "", danger = false;
  switch (kind) {
    case "current": sub = f("update.latest", { version: ver }); tail = `<button class="tbtn" type="button" data-press data-press-scale="--press-chip" data-act="check">${esc(t("update.check"))}</button>`; break;
    case "checking": sub = t("update.checking"); tail = `<span class="ring">${ic("u-spin")}</span>`; break;
    case "downloading": {
      const p = Math.max(0, Math.min(100, Math.round(s?.percent ?? 0)));
      sub = f("update.downloading", { version: NEW });
      tail = `<span class="pct" data-pct>${p}%</span><span class="ring" data-ring role="progressbar" aria-label="${esc(t("update.aria.progress"))}" aria-valuenow="${p}">${ringSVG(p)}</span>`;
      break;
    }
    case "page": sub = f("update.available", { version: NEW }); tail = `<button class="tbtn pri" type="button" data-press data-press-scale="--press-chip" data-act="open">${esc(t("update.download"))}</button>`; break;
    case "ready": sub = f("update.ready", { version: NEW }); tail = `<button class="tbtn pri" type="button" data-press data-press-scale="--press-chip" data-act="install">${esc(t("update.restart"))}</button>`; break;
    case "waiting": sub = t("update.waiting"); tail = `<button class="tbtn" type="button" data-press data-press-scale="--press-chip" data-act="cancel">${esc(t("update.cancel"))}</button>`; break;
    case "restarting": sub = t("update.restarting"); tail = `<span class="ring">${ic("u-spin")}</span>`; break;
    case "error": sub = t("update.error"); danger = true; tail = `<button class="tbtn" type="button" data-press data-press-scale="--press-chip" data-act="retry">${esc(t("update.retryShort"))}</button>`; break;
  }
  return `<div class="b-setrow st-row up-row" data-up="${kind === "checking" ? "checking" : kind}">${ic("u-up")}<span class="tx"><span class="lb">${esc(t("update.title"))}</span><span class="sub"${danger ? ' data-s="danger"' : ""}>${danger ? ic("u-alert", "sm") : ""}<span>${esc(sub)}</span></span></span><span class="tail">${tail}</span></div>`;
}
function spinUp(scope) {
  qa('use[href="#i-u-spin"]', scope).forEach((u) => {
    const svg = u.closest("svg");
    if (!svg || svg.__upSpin) return;
    svg.__upSpin = true; svg.classList.add("spin");
    if (!ui.reduce) ui.animate(svg, { rotate: 360 }, { duration: ui.sec("--dur-up-spin"), ease: "linear", repeat: Infinity });
  });
}
/** 根の画面を描き直さずに、アップデートの行だけ今の状態に合わせる（進み具合は文字と輪だけ直す） */
function refreshUp() {
  const el = viewEl("root"), g = el && q("[data-uprow]", el);
  if (!g) return;
  const kind = upRowKind(), cur = q(".up-row", g);
  if (cur && cur.dataset.up === kind) {
    if (kind === "downloading") {
      const p = Math.max(0, Math.min(100, Math.round(up?.percent ?? 0)));
      const pc = q("[data-pct]", cur), rg = q("[data-ring]", cur);
      if (pc) pc.textContent = `${p}%`;
      if (rg) { rg.innerHTML = ringSVG(p); rg.setAttribute("aria-valuenow", String(p)); }
    }
    return;
  }
  g.innerHTML = upRow();
  ui.mount(g);
  spinUp(g);
}
async function upAct(act) {
  if (SHOT) return;
  ui.sfx("tick");
  if (act === "check" || act === "retry") {
    upChecking = true; refreshUp();
    try { up = await api.invoke("update:check", undefined); } catch { /* 失敗は update:state で届く */ }
    upChecking = false; refreshUp();
  } else if (act === "install" || act === "open") {
    await api.invoke("update:install", undefined).catch(() => {});
  } else if (act === "cancel") {
    up = await api.invoke("update:cancel", undefined).catch(() => up);
    refreshUp();
  }
}
function onUpdate(s) {
  up = s;
  if (S.view === "root") refreshUp();
}

// ---------- 通話 ----------
function vCall() {
  const c = S.call;
  return group(
    item(t("st.mic"), `<span class="ui-meter mic-meter" aria-hidden="true"></span>${selBtn("mic", t("st.mic"), devLabel("mic", c.mic))}`)
    + item(t("st.spk"), `${ibtn("sound", t("st.spk.test"), 'data-act="spk"')}${selBtn("spk", t("st.spk"), devLabel("spk", c.spk))}`))
    + group(
      item(t("st.speed"), seg("speed", [["slow", t("st.speed.slow")], ["mid", t("st.speed.mid")], ["fast", t("st.speed.fast")]], c.speed))
      + item(t("st.barge"), sw("barge", c.barge, t("st.barge"))))
    + sec(t("st.stt"), group(
      (S.os === "mac" ? ""
        : choice("stt", "cohere", t("st.stt.cohere"), c.stt, { tag: t("st.tag.default"), sub: S.gpu ? t("st.gpu.name") : t("st.stt.nogpu"), dis: !S.gpu }))
      + choice("stt", "nano", t("st.stt.nano"), c.stt), 'role="radiogroup"'));
}

// ---------- 接続先（API キーだけ） ----------
function keyUses(id) {
  const n = new Set(allCands().filter((c) => c.c === id).map((c) => c.a)).size;
  const out = [];
  if (n) out.push(`<a class="st-link" href="#" data-press data-press-scale="--press-chip" data-link="char">${esc(f("st.use.agents", { n }))}</a>`);
  if (id === "fw") out.push(`<span>${esc(t("st.use.pc"))}</span>`);
  return out.join('<span aria-hidden="true">·</span>');
}
const ERR = { key: "st.err.key", model: "st.err.model", net: "st.err.net" };
function connectionStatus(k, extra = "") {
  if (k.st !== "failed" || !k.accountIssue) return stl(k, extra);
  const tail = k.tail ? `<span class="tl">${sep}${mask(k.tail)}</span>` : "";
  return `<span class="st-stl">${stat("danger", t("st.err." + k.accountIssue))}${tail}${extra}</span>`;
}
function keyRow(id) {
  const k = S.keys[id], open = S.keyForm === id, err = S.keyErr?.c === id ? S.keyErr.error : null;
  const acts = open ? ""
    : k.st === "unset" ? tb(t("pt.key.set"), 'data-act="set"', "solid")
    : `${k.st === "testing" ? "" : tb(t(k.st === "failed" ? "pt.key.retry" : "pt.key.test"), 'data-act="test"', k.st === "failed" ? "solid" : "")}${tb(t("pt.key.change"), 'data-act="edit"', "")}`;
  const form = open ? `<form class="st-form" data-kform="${id}" autocomplete="off">
      <input class="ui-field mono" type="password" data-kin aria-label="${esc(f("st.key.field", { name: connName(id) }))}" placeholder="${esc(t("pt.key.ph"))}" spellcheck="false">
      ${err ? `<p class="st-err">${stat("danger", f(ERR[err], { model: PROV[id].test || PROV[id].model, prov: connName(id) }))}</p>` : ""}
      <div class="acts"><a class="st-link" href="${esc(PROV[id].url)}" target="_blank" rel="noopener" data-make data-press data-press-scale="--press-chip">${esc(t("pt.key.make"))}</a>${tb(t("st.key.cancel"), 'data-act="cancel"', "")}${tb(t(k.st === "busy" ? "pt.testing" : "pt.key.test"), 'data-act="save" type="submit" aria-disabled="true"', "pri")}</div></form>` : "";
  const uses = keyUses(id);
  return `<div class="st-key" data-key="${id}">${mark(id)}
    <div class="hd"><span class="lb"><span>${esc(connName(id))}</span>${id === "fw" ? `<span class="st-tag">${esc(t("st.tag.default"))}</span>` : ""}</span></div>
    <div class="ln2">${connectionStatus(k)}</div>
    ${uses || acts ? `<div class="ft"><span class="uses">${uses}</span><span class="acts">${acts}</span></div>` : ""}${form}</div>`;
}
function vConn() {
  return sec(t("st.keys"), group(CONNS.map(keyRow).join(""), "data-keys"))
    + sec(t("st.pc"), group(`<div class="st-item st-wide"><span class="tx"><span class="lb mono">${esc(fw().modelName)}</span><span class="sub">${esc(connName("fw"))}</span></span></div>`));
}

// ---------- 操作の権限 ----------
function vPerm() {
  const p = S.perm;
  const osRow = (k) => item(t("st.perm." + k), p[k] ? stat("ok", t("st.perm.granted"))
    : p[k] === null ? stat("busy", t("st.perm.wait"))
    : `${stat("warn", t("st.perm.denied"))}${tb(t("st.perm.grant"), `data-act="grant" data-k="${k}"`)}`);
  const kbd = t(S.os === "mac" ? "pt.stop.kbd.mac" : "pt.stop.kbd").split("+").map((x) => `<span class="kbd">${esc(x)}</span>`).join("");
  return `<p class="st-all">${ic("shield")}<span>${esc(t("st.perm.all"))}</span></p>`
    + (S.os === "mac" ? sec(t("st.perm.mac"), group(osRow("ax") + osRow("screen") + osRow("mic"), "data-os")) : "")
    + group(item(t("st.perm.mouse"), sw("mouse", p.mouse, t("st.perm.mouse")))
      + item(t("st.perm.stop"), kbd, esc(f("st.perm.stop.sub", { name: nm() })), "kbd-row"));
}

// ---------- 秘密情報 ----------
function secRow(kind, i) {
  const r = kind === "key" ? S.secrets[i] : S.logins[i];
  const name = kind === "key" ? r.n : r.site;
  const armed = S.delArm === kind + i;
  const sub = kind === "key" ? mask(r.tail) : `<span>${esc(r.user)}</span><span class="mask" aria-hidden="true">••••••••</span>`;
  return `<div class="st-item st-secrow" data-row="${kind}${i}"><span class="tx"><span class="lb${kind === "key" ? " mono" : ""}">${esc(name)}</span><span class="sub">${sub}</span></span>
    <span class="ctl"><span class="st-del">${armed ? tb(t("st.sec.del"), `data-act="del2" data-k="${kind}" data-i="${i}"`, "danger")
      : ibtn("trash", f("st.sec.del.label", { name }), `data-act="del1" data-k="${kind}" data-i="${i}"`)}</span></span></div>`;
}
function secForm(kind) {
  const flds = kind === "key"
    ? [["n", t("st.sec.name"), "text", "mono", "EXAMPLE_TOKEN"], ["v", t("st.sec.value"), "password", "mono", ""]]
    : [["site", t("st.sec.site"), "text", "", "example.com"], ["user", t("st.sec.user"), "text", "", ""], ["pass", t("st.sec.pass"), "password", "", ""]];
  return `<form class="st-form" data-sform="${kind}" autocomplete="off">${flds.map(([k, l, ty, cls, ph]) =>
    `<input class="ui-field ${cls}" type="${ty}" data-f="${k}" aria-label="${esc(l)}" placeholder="${esc(ph || l)}" spellcheck="false">`).join("")}
    <div class="acts">${tb(t("st.key.cancel"), 'data-act="scancel"', "")}${tb(t("st.c.addbtn"), 'data-act="sadd" type="submit" aria-disabled="true"', "pri")}</div></form>`;
}
function vSecret() {
  return sec(t("st.sec.keys"), group(S.secrets.map((_, i) => secRow("key", i)).join("") + (S.secForm === "key" ? secForm("key") : addRow(t("st.sec.addkey"), "sopen-key")), 'data-sg="key"'))
    + sec(t("st.sec.logins"), group(S.logins.map((_, i) => secRow("login", i)).join("") + (S.secForm === "login" ? secForm("login") : addRow(t("st.sec.addlogin"), "sopen-login")), 'data-sg="login"'));
}

// ---------- キャラ：エージェント（振り分けの段）→ 名前・声・性格・見た目 ----------
// 候補の 1 行（オンボーディングと同じ形）：印 · 「エージェント · 接続先」 · 等幅のモデル名 · 状態の行。設定では使用率の棒と並べ替え・外すが付く
function candRow(c, i, tag, n, kst) {
  const k = { ...S.keys[c.c] }; if (kst) k.st = kst;
  const TAG = { use: ["use", "st.c.use"], skip: ["skip", "st.c.skip"] }[tag];
  const open = k.st === "failed" || k.st === "unset" ? sep + `<a class="st-link" href="#" data-press data-press-scale="--press-chip" data-link="conn" data-key="${c.c}">${esc(t("st.c.open"))}</a>` : "";
  const u = S.usage?.[c.c];
  const l4 = k.st === "unset" || u == null ? "" : `<span class="l4">${useBar(u, S.skipAt)}<span class="pct${u >= S.skipAt ? " is-over" : ""}">${esc(f("st.c.week", { p: u }))}</span></span>`;
  const who = agName(c);
  const note = c.c === "fw" ? fw().note : "";
  return `<li class="st-cand" data-i="${i}">
    <button class="st-grip" type="button" data-press aria-label="${esc(f("st.c.grip", { n: i + 1, name: who }))}" data-kbd="st.kbd.reorder" data-tip data-tip-side="left">${ic("grip", "sm")}</button>
    ${mark(c.c, tag === "use" ? "is-use" : "")}
    <span class="bd"><span class="l1"><span class="nm">${esc(who)}</span>${TAG ? stat(TAG[0], t(TAG[1])) : ""}</span>
      <span class="l2">${esc(modelOf(c.c))}</span>${note ? `<span class="st-sub">${esc(note)}</span>` : ""}<span class="l3">${connectionStatus(k, open)}</span>${l4}</span>
    ${ibtn("close", f("st.c.remove", { name: who }), `data-act="rm" data-i="${i}"${n <= 1 ? ' aria-disabled="true"' : ""}`, "left")}</li>`;
}
// PC 操作の段：固定の 1 行（鍵の印）。並べ替え・足す・外すは無い
function pcBody() {
  return `<div class="st-fits"><span class="k">${esc(t("st.fits"))}</span><span class="st-chip">${esc(t("st.fit.pc"))}</span></div>
    <ol class="st-cands"><li class="st-cand is-fixed">${ic("lock", "sm")}${mark("fw", "is-use")}
      <span class="bd"><span class="l1"><span class="nm">${esc(t("pt.tier.pc"))} · ${esc(connName("fw"))}</span></span>
        <span class="l2">${esc(fw().modelName)}</span><span class="l3">${connectionStatus(S.keys.fw)}</span></span></li></ol>
    <p class="st-sub st-lock">${ic("lock", "sm")}<span>${esc(t("pt.tier.pc.lock"))}</span></p>`;
}
const isDup = () => S.tiers[S.tier].some((c) => c.a === S.add.a && c.c === S.add.c);
// 同じ接続先のキーが保存済みなら、それを使うのが既定（キーの欄は 1 行）。別のキーは「別のキーを入れる」から
const savedTail = (c) => (S.keys[c].st !== "unset" && S.keys[c].tail) || "";
const useSaved = () => !!savedTail(S.add.c) && !S.add.own;
function addKeyFld() {
  const c = S.add.c, tail = savedTail(c), err = S.add.err;
  const right = useSaved() ? `${savedKey(tail)}${tb(t("pt.key.other"), 'data-act="aown"', "")}`
    : tail ? tb(t("pt.key.saved"), 'data-act="asaved"', "")
    : `<a class="st-link" href="${esc(PROV[c].url)}" target="_blank" rel="noopener" data-press data-press-scale="--press-chip">${esc(t("pt.key.make"))}</a>`;
  return `<div class="st-fld st-akey"><span class="k">${esc(t("st.c.key"))}</span><span class="kv">${right}</span></div>
    ${useSaved() ? "" : `<input class="ui-field mono" type="password" data-ain aria-label="${esc(f("st.key.field", { name: connName(c) }))}" placeholder="${esc(t("pt.key.ph"))}" spellcheck="false">`}
    ${err ? `<p class="st-err">${stat("danger", f(ERR[err], { model: PROV[c].test || PROV[c].model, prov: connName(c) }))}</p>` : ""}`;
}
function addForm() {
  const dup = isDup(), off = dup || !useSaved();
  return `<form class="st-form" data-aform autocomplete="off">
    <div class="st-fld"><span class="k">${esc(t("st.c.agent"))}</span>${selBtn("aa", t("st.c.agent"), AGENT_NAME[S.add.a])}</div>
    <div class="st-fld"><span class="k">${esc(t("st.c.conn"))}</span>${selBtn("ac", t("st.c.conn"), connName(S.add.c))}</div>
    <div class="st-fld"><span class="k">${esc(t("st.c.model"))}</span><span class="mono">${esc(modelOf(S.add.c))}</span></div>
    ${addKeyFld()}
    <div class="acts">${dup ? stat("warn", t("st.c.dup")) : ""}${tb(t("st.key.cancel"), 'data-act="acancel"', "")}${tb(t("st.c.addbtn"), `data-act="aadd" type="submit"${off ? ' aria-disabled="true"' : ""}`, "pri")}</div></form>`;
}
function tierBody() {
  if (S.tier === "pc") return pcBody();
  const list = S.tiers[S.tier], tags = tagsOf(list);
  return `<div class="st-fits"><span class="k">${esc(t("st.fits"))}</span>${FITS[S.tier].map((x) => `<span class="st-chip">${esc(t("st.fit." + x))}</span>`).join("")}</div>
    <p class="st-sub">${esc(f("st.c.list", { tier: t("pt.tier." + S.tier) }))}</p>
    <ol class="st-cands" data-cands>${list.map((c, i) => candRow(c, i, tags[i], list.length)).join("")}</ol>
    ${S.addOpen ? addForm() : addRow(t("st.c.add"), "aopen")}`;
}
function vChar() {
  const p = S.prof;
  return sec(t("st.agents"), group(`<div class="st-tierbar">${seg("tier", TABS.map((k) => [k, t("pt.tier." + k)]), S.tier, "st-tiers")}</div><div class="st-tierbody" data-tierbody>${tierBody()}</div>`)
    + group(item(t("st.skipat"), selBtn("skip", t("st.skipat"), f("st.skipat.v", { p: S.skipAt })))))
    + sec(t("st.name"), group(`<div class="st-name"><span class="prev"><canvas data-prev></canvas></span><input class="ui-field" type="text" data-name value="${esc(p.name)}" aria-label="${esc(t("st.name"))}" placeholder="Albireo" spellcheck="false"></div>`))
    + sec(t("st.voice"), group(VOICES.map((v) => choice("voice", v, t("st.voice." + v), p.voice)).join(""), 'role="radiogroup"')
      + `<div class="st-play">${tb(t(S.speech ? "pt.voice.stop" : "pt.voice.play"), 'data-act="vplay"', "")}</div>`)
    + sec(t("st.persona"), group(`<div class="st-persona">${seg("persona", [["polite", t("st.persona.polite")], ["casual", t("st.persona.casual")], ["short", t("st.persona.short")]], p.persona)}<textarea class="ui-field st-area" data-note aria-label="${esc(t("st.persona"))}" placeholder="${esc(t("st.persona.ph"))}">${esc(p.note)}</textarea></div>`))
    + sec(t("pt.look"), group(item(t("st.look.color"), looks(p.look, { label: t("st.look.color") }))
      + item(t("st.size"), seg("size", [["s", t("st.size.s")], ["m", t("st.size.m")], ["l", t("st.size.l")]], p.size))));
}
const VIEWS = { root: vRoot, call: vCall, conn: vConn, perm: vPerm, secret: vSecret, char: vChar };

// ---------- 描く・つなぐ ----------
const viewEl = (v) => q(`.st-view[data-view="${v}"]`);
let prevCh = null, meter = null;
function render(v, keepScroll = true) {
  const el = viewEl(v), top = el.scrollTop;
  if (v === "char" && prevCh) { prevCh.destroy?.(); prevCh = null; }
  if (v === "call") stopMeter();
  el.innerHTML = VIEWS[v]();
  ui.mount(el);
  wire(v, el);
  qa('[data-s="busy"] .ico', el).forEach(spin);
  if (v === "root") spinUp(el);
  if (keepScroll) el.scrollTop = top;
  if (v === S.view) watchFit(el);
  return el;
}
// 窓の高さを今の画面の中身に合わせる（板の上下の余白＋見出し＋中身）。長い画面は main の上限で止まり、板の中を巻く
let fitT = 0, fitLast = 0, fitHold = 0;
const fitRO = new ResizeObserver(() => fitLater());
function needH(v) {
  const el = viewEl(v);
  let b = 0;
  for (const c of el.children) if (getComputedStyle(c).position !== "absolute") b = Math.max(b, c.offsetTop + c.offsetHeight);
  return Math.ceil(sheet.offsetTop * 2 + $("views").offsetTop + b + parseFloat(getComputedStyle(el).paddingBottom));
}
function fitLater() {
  cancelAnimationFrame(fitT);
  fitT = requestAnimationFrame(() => {
    const h = Math.max(needH(S.view), fitHold);
    if (h === fitLast) return;
    fitLast = h;
    api.invoke("settings:fit", { height: h, inner: innerHeight }).catch(() => {});
  });
}
function watchFit(el) { fitRO.disconnect(); for (const c of el.children) fitRO.observe(c); fitLater(); }
function rerender(v, focusSel) {
  const had = document.activeElement && viewEl(v).contains(document.activeElement);
  render(v);
  if (had && focusSel) q(focusSel, viewEl(v))?.focus({ preventScroll: true });
}
function wire(v, el) {
  qa("[data-go]", el).forEach((b) => b.addEventListener("click", () => go(b.dataset.go)));
  if (v === "root") qa("[data-uprow] [data-act]", el).forEach((b) => b.addEventListener("click", () => upAct(b.dataset.act)));
  qa("[data-sel]", el).forEach((b) => {
    b.addEventListener("click", () => { if (b.getAttribute("aria-disabled") !== "true") toggleMenu(b); });
    b.addEventListener("keydown", (e) => menuKey(e, b));
  });
  qa("[data-link]", el).forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); go(a.dataset.link, { hl: a.dataset.key || "agents" }); }));
  qa(".st-choice", el).forEach((b) => b.addEventListener("click", () => pickChoice(b)));
  qa('[role="radiogroup"]', el).forEach((g) => g.addEventListener("keydown", (e) => {
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const bs = qa('.st-choice:not([aria-disabled="true"])', g), i = bs.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const n = bs[(i + (e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : bs.length - 1)) % bs.length];
    n.focus(); pickChoice(n);
  }));
  qa("[data-seg]", el).forEach((s) => ui.segmented(s, (val) => onSeg(s.dataset.seg, val, s)));
  qa("[data-sw]", el).forEach((s) => ui.switchEl(s, (on) => {
    if (s.dataset.sw === "barge") saveCall({ barge: on });
    if (s.dataset.sw === "mouse") { S.perm.mouse = on; save({ permissions: { ...base?.permissions, borrowMouse: on } }); }
  }));
  if (v === "call") {
    startMeter(q(".mic-meter", el));
    q('[data-act="spk"]', el)?.addEventListener("click", (e) => { void testSpeaker(S.call.spk); ui.bulge(e.currentTarget); });
  }
  if (v === "conn") qa(".st-key", el).forEach(wireKey);
  if (v === "perm") qa('[data-act="grant"]', el).forEach((b) => b.addEventListener("click", () => grant(b.dataset.k)));
  if (v === "secret") wireSecret(el);
  if (v === "char") wireChar(el);
}
function pickChoice(b) {
  if (b.getAttribute("aria-disabled") === "true" || b.getAttribute("aria-checked") === "true") return;
  const g = b.dataset.ch, v = b.dataset.v;
  qa(`.st-choice[data-ch="${g}"]`, b.parentElement).forEach((x) => {
    const on = x === b; x.setAttribute("aria-checked", String(on)); x.tabIndex = on ? 0 : -1;
  });
  const ck = q(".ck", b);
  if (ui.reduce) ui.animate(ck, { opacity: 1 }, { duration: 0 });
  else { ui.animate(ck, { opacity: 0, scale: .5 }, { duration: 0 }); ui.move(ck, { opacity: 1, scale: 1 }, "pop"); }
  ui.sfx("tick");
  if (g === "stt") saveCall({ stt: v });
  if (g === "voice") { S.prof.voice = v; saveChar(); sample(); }
}
function onSeg(name, v) {
  if (name === "speed") { saveCall({ speed: v }); return; }
  if (name === "persona") { S.prof.persona = v; saveChar(); return; }
  if (name === "size") { S.prof.size = v; saveChar(); return; }
  if (name === "tier") swapTier(v);
}

// ---------- マイクの音量（通話の節を開いている間だけ） ----------
let meterRaf = 0;
async function startMeter(el) {
  stopMeter();
  if (!el) return;
  const set = ui.meter(el);
  if (SHOT) { set(.42); return; }
  const id = ++S.nav;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: S.call.mic ? { deviceId: { exact: S.call.mic } } : true });
    if (id !== S.nav || S.view !== "call") { stream.getTracks().forEach((x) => x.stop()); return; }
    const ctx = new AudioContext(), an = ctx.createAnalyser(), buf = new Float32Array(an.fftSize);
    ctx.createMediaStreamSource(stream).connect(an);
    meter = { stream, ctx };
    const tick = () => {
      an.getFloatTimeDomainData(buf);
      let sum = 0; for (const x of buf) sum += x * x;
      set(Math.min(1, Math.sqrt(sum / buf.length) * 4));
      meterRaf = requestAnimationFrame(tick);
    };
    tick();
    if (!S.devs.mic.some((d) => d.label)) loadDevices().then(() => { if (S.view === "call") { const v = q('[data-sel="mic"] .v', viewEl("call")); if (v) v.textContent = devLabel("mic", S.call.mic); } });
  } catch { set(0); }
}
function stopMeter() {
  cancelAnimationFrame(meterRaf);
  if (meter) { meter.stream.getTracks().forEach((x) => x.stop()); meter.ctx.close().catch(() => {}); meter = null; }
}
async function loadDevices() {
  if (SHOT) return;
  try {
    const ds = await navigator.mediaDevices.enumerateDevices();
    const pick = (kind) => ds.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications")
      .map((d, i) => ({ v: d.deviceId, label: d.label || f("st.dev.n", { n: i + 1 }) }));
    S.devs = { mic: pick("audioinput"), spk: pick("audiooutput") };
  } catch { /* 機器が読めなければ「既定の機器」だけ */ }
}

// ---------- 選ぶボタンと一覧 ----------
const menu = document.createElement("div");
menu.className = "st-menu"; menu.id = "stMenu"; menu.setAttribute("role", "listbox"); menu.hidden = true;
document.body.append(menu);
let M = null;
function selDef(id) {
  const keyOpt = (c) => ({ v: c, label: connName(c), sub: S.keys[c].st === "unset" ? t("st.c.unset") : S.keys[c].st === "failed" ? t("pt.failed") : "", dis: S.keys[c].st === "unset" });
  const devOpts = (kind) => [{ v: "", label: t("st.dev.def") }, ...S.devs[kind].map((d) => ({ v: d.v, label: d.key ? t(d.key) : d.label }))];
  return {
    mic: { cur: S.call.mic, opts: devOpts("mic"), pick: (v) => { saveCall({ mic: v }); if (S.view === "call") startMeter(q(".mic-meter", viewEl("call"))); } },
    spk: { cur: S.call.spk, opts: devOpts("spk"), pick: (v) => saveCall({ spk: v }) },
    skip: { cur: S.skipAt, opts: [80, 85, 90, 95].map((v) => ({ v, label: f("st.skipat.v", { p: v }) })), pick: (v) => { S.skipAt = v; saveTiers(); rerenderTier(); } },
    aa: { cur: S.add.a, opts: Object.keys(AGENT_NAME).map((v) => ({ v, label: AGENT_NAME[v] })), pick: (v) => { S.add.a = v; if (!AGENT_CONNS[v].includes(S.add.c)) S.add.c = AGENT_CONNS[v][0]; S.add.own = false; S.add.err = null; rerenderTier('[data-sel="aa"]'); } },
    ac: {
      cur: S.add.c,
      opts: [...AGENT_CONNS[S.add.a].map(keyOpt), { v: "@conn", label: t("st.c.open"), link: true }],
      pick: (v) => { if (v === "@conn") { go("conn", { hl: S.add.c }); return; } S.add.c = v; S.add.own = false; S.add.err = null; rerenderTier('[data-sel="ac"]'); },
    },
  }[id];
}
function toggleMenu(b) { if (M && M.b === b) closeMenu(); else openMenu(b); }
function openMenu(b) {
  closeMenu(true);
  const d = selDef(b.dataset.sel);
  M = { b, d, hl: Math.max(0, d.opts.findIndex((o) => o.v === d.cur)) };
  menu.innerHTML = d.opts.map((o, i) => `<div class="st-opt${o.link ? " is-link" : ""}" role="option" id="stOpt${i}" data-i="${i}" aria-selected="${o.v === d.cur}"${o.dis ? ' aria-disabled="true"' : ""}>${ic(o.link ? "chev-r" : "check", "sm")}<span class="tx"><span>${esc(o.label)}</span>${o.sub ? `<span class="sub">${esc(o.sub)}</span>` : ""}</span></div>`).join("");
  ui.mount(menu);
  menu.hidden = false;
  const r = b.getBoundingClientRect(), gap = ui.num("--sp-1"), pad = ui.num("--sp-2");
  const w = menu.offsetWidth, h = menu.offsetHeight;
  const up = r.bottom + gap + h > innerHeight - pad && r.top - gap - h > pad;
  menu.classList.toggle("is-up", up);
  menu.style.left = Math.max(pad, Math.min(innerWidth - w - pad, r.right - w)) + "px"; // design-ignore: 一覧の置き場所（計算した座標）
  menu.style.top = (up ? r.top - gap - h : r.bottom + gap) + "px"; // design-ignore: 一覧の置き場所（計算した座標）
  b.setAttribute("aria-expanded", "true");
  ui.fade(b, { "--o": 1 }, "--dur-fast");
  hlOpt(M.hl);
  if (ui.reduce) ui.animate(menu, { opacity: [0, 1] }, { duration: ui.sec("--dur-fast") });
  else { ui.animate(menu, { opacity: 0, scale: .96, y: up ? gap : -gap }, { duration: 0 }); ui.move(menu, { opacity: 1, scale: 1, y: 0 }, "pop", "--dur-fast"); }
  ui.sfx("tick");
}
function closeMenu(instant) {
  if (!M) return;
  const b = M.b; M = null;
  b.setAttribute("aria-expanded", "false"); b.removeAttribute("aria-activedescendant");
  ui.fade(b, { "--o": 0 }, "--dur-fast");
  if (instant || ui.reduce) { menu.hidden = true; return; }
  ui.fade(menu, { opacity: 0 }, "--dur-fast").then(() => { if (!M) menu.hidden = true; });
}
function hlOpt(i) {
  if (!M) return;
  M.hl = i;
  qa(".st-opt", menu).forEach((o, j) => o.classList.toggle("is-hl", j === i));
  M.b.setAttribute("aria-activedescendant", "stOpt" + i);
}
function choose(i) {
  if (!M) return;
  const o = M.d.opts[i]; if (!o || o.dis) return;
  const b = M.b, d = M.d, sel = b.dataset.sel;
  closeMenu();
  if (o.link) { d.pick(o.v); return; }
  if (o.v !== d.cur) {
    d.pick(o.v);
    const v = q(".v", b); if (v && b.isConnected) v.textContent = o.label;
    if (sel === "mic" || sel === "spk") rerenderRootLater();
  }
  if (b.isConnected) b.focus({ preventScroll: true });
  else q(`[data-sel="${sel}"]`)?.focus({ preventScroll: true });
}
function menuKey(e, b) {
  const open = M && M.b === b;
  const n = open ? M.d.opts.length : 0;
  const step = (dir) => { let i = M.hl; for (let k = 0; k < n; k++) { i = (i + dir + n) % n; if (!M.d.opts[i].dis) break; } hlOpt(i); };
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (!open) openMenu(b); else step(e.key === "ArrowDown" ? 1 : -1); }
  else if ((e.key === "Enter" || e.key === " ") && open) { e.preventDefault(); choose(M.hl); }
  else if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); closeMenu(); }
  else if (e.key === "Tab" && open) closeMenu();
}
menu.addEventListener("pointermove", (e) => { const o = e.target.closest(".st-opt"); if (o && M && o.getAttribute("aria-disabled") !== "true") hlOpt(+o.dataset.i); });
menu.addEventListener("click", (e) => { const o = e.target.closest(".st-opt"); if (o) choose(+o.dataset.i); });
document.addEventListener("pointerdown", (e) => { if (M && !menu.contains(e.target) && !M.b.contains(e.target)) closeMenu(); }, true);
document.addEventListener("scroll", (e) => { if (M && !menu.contains(e.target)) closeMenu(true); }, true);

// ---------- 接続先：確かめる・入れる・替える ----------
function wireKey(row) {
  const id = row.dataset.key;
  qa("[data-act]", row).forEach((b) => b.addEventListener("click", (e) => {
    const a = b.dataset.act;
    if (a === "test") testKey(id);
    if (a === "edit" || a === "set") openKeyForm(id);
    if (a === "cancel") { e.preventDefault(); closeKeyForm(id); }
  }));
  const form = q("form", row);
  if (!form) return;
  const inp = q("[data-kin]", form), ok = q('[data-act="save"]', form);
  inp.addEventListener("input", () => ok.setAttribute("aria-disabled", String(!inp.value.trim())));
  inp.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeKeyForm(id); } });
  form.addEventListener("submit", (e) => { e.preventDefault(); saveKey(id, inp); });
}
function rerenderKey(id, focusSel) {
  const old = q(`.st-key[data-key="${id}"]`, viewEl("conn")); if (!old) return null;
  const had = old.contains(document.activeElement);
  const tmp = document.createElement("div"); tmp.innerHTML = keyRow(id);
  const row = tmp.firstElementChild; old.replaceWith(row);
  ui.mount(row); wireKey(row);
  if (had && focusSel) q(focusSel, row)?.focus({ preventScroll: true });
  qa('[data-s="busy"] .ico', row).forEach(spin);
  return row;
}
/** キーの状態が変わったら、見えている所（接続先の行・振り分けの段・最初の画面）を描き直す */
function keyChanged(id, focusSel) {
  const row = S.view === "conn" ? rerenderKey(id, focusSel) : null;
  if (S.view === "char") rerenderTier();
  if (S.view === "root") render("root");
  return row;
}
async function openKeyForm(id) {
  S.keyForm = id; S.keyErr = null;
  const row = rerenderKey(id), form = q("form", row);
  if (!ui.reduce) { const h = form.offsetHeight; ui.animate(form, { height: 0, opacity: 0 }, { duration: 0 }); await ui.move(form, { height: h, opacity: 1 }, "morph", "--dur-base"); form.style.height = ""; }
  q("[data-kin]", row)?.focus();
}
async function closeKeyForm(id) {
  const row = q(`.st-key[data-key="${id}"]`, viewEl("conn")), form = row && q("form", row);
  if (form && !ui.reduce) await ui.move(form, { height: 0, opacity: 0 }, "morph", "--dur-fast");
  S.keyForm = null; S.keyErr = null;
  rerenderKey(id, S.keys[id].st === "unset" ? '[data-act="set"]' : '[data-act="edit"]');
}
function cheer(row, ok) {
  const st = row && q(".ln2 .st-stat", row);
  if (!st) return;
  if (ok) { ui.bulge(st, 1.12); ui.sfx("done"); }
  else if (!ui.reduce) { const d = ui.num("--sp-1"); ui.animate(st, { x: [0, -d, d, -d / 2, 0] }, { duration: ui.sec("--dur-base") }); ui.sfx("off"); }
}
// 新しいキー：キー → モデルの応答の 2 段で確かめ、通ったら保存する。値はすぐ欄から消す
async function saveKey(id, inp) {
  const value = inp.value.trim(); if (!value) return;
  const k = S.keys[id], prev = { ...k };
  inp.readOnly = true;
  say(t("pt.testing"));
  let r;
  if (SHOT) { await wait("--dur-beat"); r = { ok: true, ms: 470, tail: value.slice(-4) }; }
  else r = await verifyKey(id, value);
  inp.value = "";
  // キーは正しいが Fireworks のアカウントが止まっている：キーは保存済み。「利用停止中」で残し、戻れば自動で使う
  if (!r.ok && r.issue) {
    Object.assign(k, { st: "failed", tail: r.tail, ms: null, accountIssue: r.issue });
    S.keyForm = null; S.keyErr = null;
    cheer(keyChanged(id, '[data-act="test"]'), false);
    say(t("st.err." + r.issue));
    return;
  }
  if (!r.ok) {
    Object.assign(k, prev);
    S.keyErr = { c: id, error: r.error };
    const row = rerenderKey(id); q("[data-kin]", row)?.focus();
    const st = row && q(".st-err .st-stat", row);
    if (st && !ui.reduce) { const d = ui.num("--sp-1"); ui.animate(st, { x: [0, -d, d, -d / 2, 0] }, { duration: ui.sec("--dur-base") }); }
    ui.sfx("off"); say(f(ERR[r.error], { model: PROV[id].test || PROV[id].model, prov: connName(id) }));
    return;
  }
  Object.assign(k, { st: "ok", tail: r.tail, ms: r.ms, accountIssue: null });
  S.keyForm = null; S.keyErr = null;
  cheer(keyChanged(id, '[data-act="edit"]'), true);
  say(t("pt.ok"));
}
// 保存してあるキーを確かめ直す（キーの値は画面に来ない）
async function testKey(id, quiet = false) {
  const k = S.keys[id]; if (k.st === "testing" || k.st === "unset") return;
  if (!quiet) { k.st = "testing"; keyChanged(id, '[data-act="edit"]'); }
  let r;
  if (SHOT) { await wait("--dur-beat"); r = S.failOn === id ? { ok: false, error: "key" } : { ok: true, ms: k.ms || 470 }; }
  else r = await api.invoke("secrets:test", { name: PROV[id].secret, model: PROV[id].test || undefined }).catch(() => ({ ok: false, error: "net" }));
  // secrets:test は鍵とモデルを順に試し、Nexus も使えなかった場合だけ最後の HTTP 番号を返す。
  const issue = fireworksIssue(PROV[id].secret, Number(r.detail?.match(/HTTP (\d+)$/)?.[1]));
  if (quiet && r.error === "net" && !issue) return;
  const was = k.st, oldIssue = k.accountIssue;
  k.accountIssue = issue;
  k.st = r.ok ? "ok" : "failed";
  if (r.ok) k.ms = r.ms ?? k.ms;
  if (quiet && was === k.st && oldIssue === issue) { if (r.ok && S.view === "conn" && !S.keyForm) rerenderKey(id); return; }
  const row = keyChanged(id, r.ok ? '[data-act="edit"]' : '[data-act="test"]');
  if (!quiet) cheer(row, r.ok);
}

// ---------- 操作の権限：macOS の許可 ----------
async function grant(k) {
  S.perm[k] = null; rerender("perm"); ui.sfx("tick");
  if (SHOT) return;
  const MK = { ax: "acc", screen: "scr", mic: "mic" };
  api.invoke("settings:openMacPerm", { k: MK[k] }).catch(() => {});
  for (let i = 0; i < 90 && S.perm[k] === null; i++) {
    await wait("--dur-beat", 2);
    const got = await api.invoke("settings:macPerms").catch(() => null);
    if (got?.[MK[k]]) {
      S.perm[k] = true; if (S.view === "perm") rerender("perm");
      const st = qa("[data-os] .st-stat", viewEl("perm"))[["ax", "screen", "mic"].indexOf(k)];
      st && ui.bulge(st, 1.12); ui.sfx("done");
      return;
    }
  }
  if (S.perm[k] === null) { S.perm[k] = false; if (S.view === "perm") rerender("perm"); }
}

// ---------- 秘密情報：足す・2 回押して消す ----------
function wireSecret(el) {
  qa("[data-act]", el).forEach((b) => b.addEventListener("click", (e) => {
    const a = b.dataset.act, kind = b.dataset.k, i = +b.dataset.i;
    if (a === "sopen-key" || a === "sopen-login") openSecForm(a.slice(6));
    if (a === "scancel") { e.preventDefault(); closeSecForm(); }
    if (a === "del1") armDel(kind, i);
    if (a === "del2") doDel(kind, i);
  }));
  qa("form[data-sform]", el).forEach((form) => {
    const kind = form.dataset.sform, ins = qa("input", form), ok = q('[data-act="sadd"]', form);
    form.addEventListener("input", () => ok.setAttribute("aria-disabled", String(!ins.every((x) => x.value.trim()))));
    form.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSecForm(); } });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!ins.every((x) => x.value.trim())) return;
      const v = Object.fromEntries(ins.map((x) => [x.dataset.f, x.value.trim()]));
      ins.forEach((x) => { x.value = ""; });   // 値を画面に残さない
      let name;
      if (kind === "key") {
        name = v.n.toUpperCase().replace(/[^A-Z0-9_]/g, "_");
        if (!SHOT) await api.invoke("secrets:set", { name, value: v.v }).catch(() => {});
        S.secrets = S.secrets.filter((x) => x.n !== name).concat({ n: name, tail: v.v.length >= 8 ? v.v.slice(-4) : "" });
      } else {
        name = v.site;
        if (!SHOT) await api.invoke("secrets:set", { name: LOGIN + v.site, value: v.pass, user: v.user }).catch(() => {});
        S.logins = S.logins.filter((x) => x.site !== v.site).concat({ site: v.site, user: v.user });
      }
      S.secForm = null;
      render("secret");
      const rows = qa(`[data-sg="${kind}"] .st-secrow`, viewEl("secret"));
      flash(rows[rows.length - 1]); say(f("st.sec.added", { name })); ui.sfx("done");
      q(`[data-act="sopen-${kind}"]`, viewEl("secret"))?.focus({ preventScroll: true });
    });
  });
}
async function openSecForm(kind) {
  S.secForm = kind; S.delArm = null; render("secret");
  const form = q(`form[data-sform="${kind}"]`, viewEl("secret"));
  if (!ui.reduce) { const h = form.offsetHeight; ui.animate(form, { height: 0, opacity: 0 }, { duration: 0 }); await ui.move(form, { height: h, opacity: 1 }, "morph", "--dur-base"); form.style.height = ""; }
  q("input", form)?.focus();
}
async function closeSecForm() {
  const kind = S.secForm, form = q("form[data-sform]", viewEl("secret"));
  if (form && !ui.reduce) await ui.move(form, { height: 0, opacity: 0 }, "morph", "--dur-fast");
  S.secForm = null; render("secret");
  q(`[data-act="sopen-${kind}"]`, viewEl("secret"))?.focus({ preventScroll: true });
}
function armDel(kind, i) {
  S.delArm = kind + i;
  const row = q(`[data-row="${kind}${i}"]`, viewEl("secret"));
  const slot = q(".st-del", row);
  const name = kind === "key" ? S.secrets[i].n : S.logins[i].site;
  slot.innerHTML = tb(t("st.sec.del"), `data-act="del2" data-k="${kind}" data-i="${i}" aria-label="${esc(f("st.sec.del.label", { name }))}"`, "danger");
  const b = slot.firstElementChild; ui.mount(slot);
  b.addEventListener("click", () => doDel(kind, i));
  const back = () => { if (S.delArm === kind + i) { S.delArm = null; rerender("secret", `[data-row="${kind}${i}"] [data-act="del1"]`); } };
  b.addEventListener("blur", () => requestAnimationFrame(back));
  b.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); back(); } });
  if (!ui.reduce) { ui.animate(b, { opacity: 0, scale: .9 }, { duration: 0 }); ui.move(b, { opacity: 1, scale: 1 }, "pop"); }
  b.focus();
}
async function doDel(kind, i) {
  S.delArm = null;
  const row = q(`[data-row="${kind}${i}"]`, viewEl("secret"));
  const name = kind === "key" ? S.secrets[i].n : S.logins[i].site;
  if (!SHOT) await api.invoke("secrets:delete", { name: kind === "key" ? name : LOGIN + name }).catch(() => {});
  if (row && !ui.reduce) await ui.move(row, { height: 0, opacity: 0, paddingTop: 0, paddingBottom: 0 }, "morph", "--dur-fast");
  (kind === "key" ? S.secrets : S.logins).splice(i, 1);
  render("secret"); say(f("st.sec.removed", { name })); ui.sfx("close");
  q(`[data-act="sopen-${kind}"]`, viewEl("secret"))?.focus({ preventScroll: true });
}

// ---------- キャラ：段・候補・並べ替え・足す・外す ----------
function wireChar(el) {
  wireTier();
  const inp = q("[data-name]", el);
  inp.addEventListener("input", () => { S.prof.name = inp.value; names(); saveChar(); });
  inp.addEventListener("blur", () => { if (!inp.value.trim()) { inp.value = ""; S.prof.name = ""; names(); } });
  q("[data-note]", el).addEventListener("input", (e) => { S.prof.note = e.target.value; saveChar(); });
  q('[data-act="vplay"]', el).addEventListener("click", () => (S.speech ? stopSample() : sample()));
  wireLooks(q(".st-looks", el), (v) => setLook(v));
  prevCh = A.createCharacter(q("[data-prev]", el), { state: "on", interactive: false });
}
function wireTier() {
  const body = q("[data-tierbody]", viewEl("char")); if (!body) return;
  qa("[data-act]", body).forEach((b) => b.addEventListener("click", (e) => {
    const a = b.dataset.act;
    if (a === "rm") removeCand(+b.dataset.i, b);
    if (a === "aopen") openAdd();
    if (a === "acancel") { e.preventDefault(); closeAdd(); }
    if (a === "aown" || a === "asaved") {
      S.add.own = a === "aown"; S.add.err = null; ui.sfx("tick");
      const b2 = rerenderTier();
      (S.add.own ? q("[data-ain]", b2) : q('[data-act="aown"]', b2))?.focus({ preventScroll: true });
    }
  }));
  const form = q("form[data-aform]", body);
  if (form) {
    const ain = q("[data-ain]", form), ok = q('[data-act="aadd"]', form);
    ain?.addEventListener("input", () => ok.setAttribute("aria-disabled", String(isDup() || !ain.value.trim())));
    form.addEventListener("submit", (e) => { e.preventDefault(); addCand(); });
    form.addEventListener("keydown", (e) => { if (e.key === "Escape" && !M) { e.preventDefault(); e.stopPropagation(); closeAdd(); } });
  }
  qa(".st-grip", body).forEach((g) => {
    g.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      const i = +g.closest(".st-cand").dataset.i;
      moveCand(i, i + (e.key === "ArrowUp" ? -1 : 1), true);
    });
    g.addEventListener("pointerdown", (e) => dragStart(e, g));
  });
}
// 段の中身だけ描き直す（選ぶボタン・リンクもつなぎ直す）
function rerenderTier(focusSel) {
  const body = q("[data-tierbody]", viewEl("char")); if (!body) return null;
  const had = body.contains(document.activeElement);
  body.innerHTML = tierBody();
  ui.mount(body);
  qa("[data-sel]", body).forEach((b) => {
    b.addEventListener("click", () => { if (b.getAttribute("aria-disabled") !== "true") toggleMenu(b); });
    b.addEventListener("keydown", (e) => menuKey(e, b));
  });
  qa("[data-link]", body).forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); go(a.dataset.link, { hl: a.dataset.key }); }));
  wireTier();
  const skip = q('[data-sel="skip"] .v', viewEl("char")); if (skip) skip.textContent = f("st.skipat.v", { p: S.skipAt });
  if (had && focusSel) q(focusSel, body)?.focus({ preventScroll: true });
  rerenderRootLater();
  return body;
}
const keyOf = (c) => c.a + "·" + c.c;
function moveCand(i, j, kb) {
  const list = S.tiers[S.tier]; if (j < 0 || j >= list.length) return;
  const before = new Map(qa(".st-cand", viewEl("char")).map((li, k) => [keyOf(list[k]), li.getBoundingClientRect().top]));
  const [c] = list.splice(i, 1); list.splice(j, 0, c);
  saveTiers();
  const body = rerenderTier();
  const lis = qa(".st-cand", body);
  lis.forEach((li, k) => {
    const dy = (before.get(keyOf(list[k])) ?? 0) - li.getBoundingClientRect().top;
    if (dy && !ui.reduce) { ui.animate(li, { y: dy }, { duration: 0 }); ui.move(li, { y: 0 }, "slide"); }
  });
  if (kb) q(".st-grip", lis[j])?.focus({ preventScroll: true });
  say(f("st.c.moved", { name: agName(c), n: j + 1 })); ui.sfx("tick");
}
async function removeCand(i, b) {
  const list = S.tiers[S.tier];
  if (list.length <= 1 || b.getAttribute("aria-disabled") === "true") return;
  const li = b.closest(".st-cand");
  if (!ui.reduce) await ui.move(li, { opacity: 0, height: 0, paddingTop: 0, paddingBottom: 0, scale: .98 }, "morph", "--dur-fast");
  const [c] = list.splice(i, 1);
  saveTiers();
  const body = rerenderTier();
  q(`.st-cand[data-i="${Math.min(i, list.length - 1)}"] [data-act="rm"]`, body)?.focus({ preventScroll: true });
  say(f("st.c.removed", { name: agName(c) })); ui.sfx("close");
}
async function openAdd() {
  S.addOpen = true; S.add = { a: "oc", c: "or" };
  if (isDup()) S.add = { a: "cx", c: "oa" };
  const body = rerenderTier();
  const form = q("form[data-aform]", body);
  if (!ui.reduce) { const h = form.offsetHeight; ui.animate(form, { height: 0, opacity: 0 }, { duration: 0 }); await ui.move(form, { height: h, opacity: 1 }, "morph", "--dur-base"); form.style.height = ""; }
  q('[data-sel="aa"]', body)?.focus({ preventScroll: true });
}
async function closeAdd() {
  const form = q("form[data-aform]", viewEl("char"));
  if (form && !ui.reduce) await ui.move(form, { height: 0, opacity: 0 }, "morph", "--dur-fast");
  S.addOpen = false;
  q('[data-act="aopen"]', rerenderTier())?.focus({ preventScroll: true });
}
// 足す前に確かめる：保存済みのキーでもモデルの応答（2 段目）まで通す。新しいキーは確かめてから保存する
async function addCand() {
  if (isDup() || S.add.busy) return;
  const form = q("form[data-aform]", viewEl("char")), inp = form && q("[data-ain]", form), ok = form && q('[data-act="aadd"]', form);
  const id = S.add.c, k = S.keys[id], saved = useSaved(), value = inp?.value.trim() || "";
  if (!saved && !value) return;
  S.add.busy = true; S.add.err = null;
  if (inp) inp.readOnly = true;
  if (ok) { ok.textContent = t("pt.testing"); ok.setAttribute("aria-disabled", "true"); }
  say(t("pt.testing"));
  let r;
  if (SHOT) { await wait("--dur-beat"); r = { ok: true, ms: k.ms || 470, tail: saved ? k.tail : value.slice(-4) }; }
  else r = saved ? await verifySaved(id) : await verifyKey(id, value);
  if (inp) inp.value = "";   // 値を画面に残さない
  S.add.busy = false;
  if (!r.ok) {
    S.add.err = r.error;
    const body = rerenderTier(), st = q("form[data-aform] .st-err .st-stat", body);
    if (st && !ui.reduce) { const d = ui.num("--sp-1"); ui.animate(st, { x: [0, -d, d, -d / 2, 0] }, { duration: ui.sec("--dur-base") }); }
    (q("[data-ain]", body) || q('[data-act="aown"]', body))?.focus({ preventScroll: true });
    ui.sfx("off"); say(f(ERR[r.error], { model: PROV[id].test || PROV[id].model, prov: connName(id) }));
    return;
  }
  Object.assign(k, saved ? { st: "ok", ms: r.ms ?? k.ms } : { st: "ok", tail: r.tail, ms: r.ms });
  const c = { a: S.add.a, c: S.add.c };
  S.tiers[S.tier].push(c); S.addOpen = false;
  saveTiers();
  const body = rerenderTier();
  const lis = qa(".st-cand", body), li = lis[lis.length - 1];
  if (!ui.reduce) { ui.animate(li, { opacity: 0, y: -ui.num("--sz-rise") }, { duration: 0 }); ui.move(li, { opacity: 1, y: 0 }, "pop"); }
  flash(li); say(f("st.c.added", { name: agName(c) })); ui.sfx("done");
  q('[data-act="aopen"]', body)?.focus({ preventScroll: true });
}
// 段を替える：向きに合わせて横に滑らせ、高さを寄せる
async function swapTier(v) {
  const from = TABS.indexOf(S.tier), to = TABS.indexOf(v);
  S.tier = v; S.addOpen = false;
  const body = q("[data-tierbody]", viewEl("char"));
  const h0 = body.offsetHeight, dx = (to > from ? 1 : -1) * ui.num("--sp-5");
  if (!ui.reduce) await ui.move(body, { opacity: 0, x: -dx }, "slide", "--dur-fast");
  rerenderTier();
  if (ui.reduce) return;
  const h1 = body.offsetHeight;
  ui.animate(body, { x: dx, height: h0 }, { duration: 0 });
  ui.move(body, { opacity: 1, x: 0, height: h1 }, "morph").then(() => { body.style.height = ""; });
  ui.animate(qa(".st-cand", body), { opacity: [0, 1], y: [ui.num("--sz-rise"), 0] }, { duration: ui.sec("--dur-base"), delay: ui.stagger(ui.sec("--dur-stagger")) });
}
// 引っぱって並べ替え
function dragStart(e, g) {
  if (e.button !== 0) return;
  const li = g.closest(".st-cand"), ol = li.parentElement, i0 = +li.dataset.i;
  const lis = qa(".st-cand", ol), y0 = e.clientY;
  const mids = lis.map((x) => { const r = x.getBoundingClientRect(); return r.top + r.height / 2; });
  const hgt = li.getBoundingClientRect().height + ui.num("--sp-0");
  let to = i0;
  g.setPointerCapture(e.pointerId);
  li.classList.add("is-lift"); ui.move(li, { scale: ui.num("--press-lift") }, "pop"); ui.sfx("tick");
  const onMove = (ev) => {
    const dy = ev.clientY - y0;
    ui.animate(li, { y: dy }, { duration: 0 });
    const c = mids[i0] + dy;
    let n = i0;
    for (let k = 0; k < mids.length; k++) { if (k < i0 && c < mids[k]) { n = k; break; } if (k > i0 && c > mids[k]) n = k; }
    if (n !== to) {
      to = n;
      lis.forEach((x, k) => { if (k === i0) return; const off = k >= Math.min(i0, to) && k <= Math.max(i0, to) ? (to > i0 ? -hgt : hgt) : 0; ui.move(x, { y: off }, "slide"); });
      ui.sfx("tick");
    }
  };
  const onUp = () => {
    g.removeEventListener("pointermove", onMove); g.removeEventListener("pointerup", onUp); g.removeEventListener("pointercancel", onUp);
    li.classList.remove("is-lift");
    if (to === i0) { ui.move(li, { y: 0, scale: 1 }, "pop"); return; }
    const list = S.tiers[S.tier], [c] = list.splice(i0, 1); list.splice(to, 0, c);
    saveTiers();
    const body = rerenderTier();
    const nl = qa(".st-cand", body)[to];
    if (!ui.reduce) { ui.animate(nl, { scale: ui.num("--press-lift") }, { duration: 0 }); ui.move(nl, { scale: 1 }, "pop"); }
    q(".st-grip", nl)?.focus({ preventScroll: true });
    say(f("st.c.moved", { name: agName(c), n: to + 1 }));
  };
  g.addEventListener("pointermove", onMove); g.addEventListener("pointerup", onUp); g.addEventListener("pointercancel", onUp);
}

// ---------- 名前・声・見た目 ----------
const live = $("live");
const say = (s) => { live.textContent = ""; requestAnimationFrame(() => { live.textContent = s; }); };
function flash(el) { if (!el) return; ui.animate(el, { "--hl": 1 }, { duration: 0 }); ui.fade(el, { "--hl": 0 }, "--dur-slow"); }
function names() {
  if (S.view === "char") $("st-title").textContent = nm();
  const lb = q('[data-go="char"] .lb', viewEl("root")); if (lb) lb.textContent = nm();
}
// 「声を聞く」と「止める」は同じボタン。押すと文字だけ入れ替え、ふくらませる
function setPlay(on) {
  const b = q('[data-act="vplay"]', viewEl("char")); if (!b) return;
  const s = t(on ? "pt.voice.stop" : "pt.voice.play");
  if (b.textContent !== s) { b.textContent = s; ui.bulge(b); }
}
function endSample(sp) {
  if (S.speech !== sp) return;
  S.speech = null; setPlay(false);
  prevCh?.setLevel(0); prevCh?.setState("on");
}
// 保存前の声・速度・出力機器をそのまま見本に使う。
async function sample() {
  if (S.speech) { const old = S.speech; S.speech = null; old.stop(); }
  const text = f("st.voice.line", { name: nm() });
  const sp = previewVoice(text, { voice: S.prof.voice, speed: S.call.speed, speakerId: S.call.spk, onLevel: (v) => prevCh?.setLevel(v) });
  S.speech = sp; prevCh?.setState("speaking"); setPlay(true);
  await sp.done;
  endSample(sp);
}
function stopSample() { const sp = S.speech; if (!sp) return; sp.stop(); endSample(sp); ui.sfx("tick"); }
// 見た目の色：選ぶとその場でキャラの色が変わる（メインの星には settings:changed で A が当てる）
function setLook(v, instant) {
  S.prof.look = v;
  document.body.dataset.look = v;
  prevCh?.refreshTheme?.();
  if (instant) return;
  saveChar(); ui.sfx("tick");
}

// ---------- 窓・節を移る ----------
const sheet = $("sheet");
ui.mount();
function setTitle(v, instant) {
  const h = $("st-title"), s = titleOf(v);
  if (instant || ui.reduce) { h.textContent = s; return; }
  ui.fade(h, { opacity: 0 }, "--dur-fast").then(() => { h.textContent = s; ui.fade(h, { opacity: 1 }, "--dur-fade"); });
}
function backSlot(on, instant) {
  const slot = $("backSlot"), b = $("back"), w = on ? ui.num("--sz-btn") : 0;
  b.tabIndex = on ? 0 : -1; b.setAttribute("aria-hidden", String(!on));
  if (instant || ui.reduce) { ui.animate(slot, { width: w }, { duration: 0 }); ui.animate(b, { opacity: on ? 1 : 0, scale: on ? 1 : .6 }, { duration: 0 }); return; }
  ui.move(slot, { width: w }, "morph");
  ui.move(b, { opacity: on ? 1 : 0, scale: on ? 1 : .6 }, "pop");
}
async function go(v, { back = false, hl = null, instant = false } = {}) {
  if (v === S.view) { if (hl) highlight(v, hl); return; }
  closeMenu(true);
  if (S.view === "call") stopMeter();
  const id = ++S.nav, from = S.view, oldEl = viewEl(from);
  // 長い画面へは滑る前に窓を伸ばし、短い画面へは滑り終えてから縮める
  fitHold = instant || ui.reduce ? 0 : needH(from);
  S.view = v;
  const newEl = render(v, false);
  newEl.scrollTop = 0;
  const dir = v === "root" || back ? -1 : 1;
  setTitle(v, instant); backSlot(v !== "root", instant);
  newEl.hidden = false;
  const W = $("views").offsetWidth;
  const focusNext = () => {
    if (v === "root") q(`[data-go="${from}"]`, newEl)?.focus({ preventScroll: true });
    else if (!hl) $("back").focus({ preventScroll: true });
    if (hl) highlight(v, hl);
  };
  if (instant || ui.reduce) {
    oldEl.hidden = true; ui.animate(newEl, { x: 0, opacity: 1 }, { duration: 0 });
    if (!instant) focusNext(); else if (hl) highlight(v, hl);
    return;
  }
  ui.sfx("tick");
  ui.animate(newEl, { x: dir * W, opacity: 1 }, { duration: 0 });
  ui.move(oldEl, { x: -dir * W * .25, opacity: 0 }, "slide", "--dur-fast").then(() => { if (S.view !== from) { oldEl.hidden = true; ui.animate(oldEl, { x: 0, opacity: 1 }, { duration: 0 }); } });
  await ui.move(newEl, { x: 0 }, "slide");
  if (S.nav === id) { fitHold = 0; fitLater(); focusNext(); }
}
function highlight(v, what) {
  const el = viewEl(v);
  let target = null;
  if (v === "conn") target = q(`.st-key[data-key="${what}"]`, el);
  if (v === "char") target = q(".st-tierbar", el)?.parentElement;
  if (!target) return;
  target.scrollIntoView({ block: "nearest", behavior: ui.reduce ? "auto" : "smooth" });
  flash(target);
  q(v === "char" ? '.st-tiers [aria-pressed="true"]' : "[data-act]", target)?.focus({ preventScroll: true });
}
let rootT = 0;
function rerenderRootLater() { cancelAnimationFrame(rootT); rootT = requestAnimationFrame(() => { if (S.view !== "root") render("root"); }); }

// 開く：板がパネルの側（右下）から出る。閉じる：縮んで窓を閉じる
function showSheet() {
  if (ui.reduce) { ui.animate(sheet, { opacity: [0, 1] }, { duration: ui.sec("--dur-fade") }); return; }
  ui.animate(sheet, { opacity: 0, scale: .92 }, { duration: 0 });
  ui.move(sheet, { opacity: 1, scale: 1 }, "sheet", "--dur-base");
  const rows = qa("[data-stagger]", viewEl("root"));
  ui.animate(rows, { opacity: 0, y: ui.num("--sz-rise") }, { duration: 0 });
  ui.animate(rows, { opacity: 1, y: 0 }, { type: "spring", ...ui.spring("pop"), delay: ui.stagger(ui.sec("--dur-stagger"), { startDelay: ui.sec("--dur-fast") }) });
}
let closing = false;
async function closeWin() {
  if (closing || SHOT) return;
  closing = true;
  closeMenu(true); stopMeter(); S.speech?.stop();
  clearTimeout(saveT);
  if (Object.keys(pending).length) { const p = pending; pending = {}; await api.invoke("settings:set", p).catch(() => {}); }
  ui.sfx("close");
  if (!ui.reduce) await ui.move(sheet, { opacity: 0, scale: .96 }, "slide", "--dur-fast");
  window.close();
}
$("close").addEventListener("click", () => closeWin());
// 明暗・言葉（見出しの右）。節は増やさない。押すとこの窓にすぐ当て、保存で全部の窓に配る
$("prefs").innerHTML = prefs();
wirePrefs($("prefs"), (p) => save(p));
$("back").addEventListener("click", () => go("root", { back: true }));
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === ",") { e.preventDefault(); closeWin(); return; }
  if (e.key !== "Escape" || e.defaultPrevented) return;
  if (M) { const b = M.b; closeMenu(); b.focus(); return; }
  if (S.speech) { stopSample(); return; }
  if (S.view !== "root") go("root", { back: true }); else closeWin();
});
addEventListener("resize", () => closeMenu(true));
addEventListener("albireo:lang", () => { render(S.view); setTitle(S.view, true); if (S.view !== "root") render("root"); });

// ---------- 本物のデータを読む ----------
function readTiers(s) {
  const byId = new Map((s.agents || []).map((a) => [a.id, a]));
  const all = (s.agents || []).filter((a) => a.enabled !== false).map(pairOf).filter(Boolean);
  const uniq = (xs) => xs.filter((x, i) => xs.findIndex((y) => keyOf(y) === keyOf(x)) === i);
  const out = {};
  for (const k of TIERS) {
    const ids = s.routing?.tiers?.[k];
    out[k] = uniq(ids ? ids.map((id) => pairOf(byId.get(id))).filter(Boolean) : all);
    if (!out[k].length) out[k] = [{ a: "cc", c: "fw" }];
  }
  return out;
}
function readSettings(s) {
  base = s;
  applyTheme(s);
  const c = s.call || {};
  S.call = { mic: c.micId || "", spk: c.speakerId || "", speed: c.speed || "mid", barge: c.barge !== false,
    stt: c.stt === "cohere-nano" ? "nano" : c.stt === "cohere-gpu" ? "cohere" : S.gpu ? "cohere" : "nano" };
  if (!S.gpu || S.os === "mac") S.call.stt = "nano";
  S.skipAt = s.routing?.skipAt ?? 85;
  S.tiers = readTiers(s);
  S.perm.mouse = s.permissions?.borrowMouse !== false;
  const ch = s.character || {};
  S.prof = { name: ch.name || "Albireo", voice: ch.voice || "soft", persona: ch.persona || "polite", note: ch.note || "", size: ch.size || "m", look: ch.look || "gold" };
}
function readSecrets(list) {
  for (const c of CONNS) {
    const m = list.find((x) => x.name === PROV[c].secret), k = S.keys[c];
    if (!m) Object.assign(k, { st: "unset", tail: "", ms: null });
    else { if (k.st === "unset") k.st = "ok"; k.tail = m.hint; }
  }
  S.secrets = list.filter((x) => !CONN_SECRETS.has(x.name) && !x.name.startsWith(LOGIN)).map((x) => ({ n: x.name, tail: x.hint }));
  S.logins = list.filter((x) => x.name.startsWith(LOGIN)).map((x) => ({ site: x.name.slice(LOGIN.length), user: x.user || "" }));
}
// キーごとの週の使用率（B の agent:usage。キーの名前 → 0〜100 か null）。null は出さない
async function readUsage() {
  const u = await api.invoke("agent:usage").catch(() => null);
  if (!u) return;
  S.usage = Object.fromEntries(CONNS.map((c) => [c, u[PROV[c].secret] ?? null]));
  if (S.view === "char" && !S.addOpen) rerenderTier();
  if (S.view === "root") render("root");
}
async function boot() {
  const [settings, env, perms, secrets, route, , upState] = await Promise.all([
    api.invoke("settings:get").catch(() => null),
    api.invoke("settings:env").catch(() => ({ platform: api.platform, gpu: true })),
    api.invoke("settings:macPerms").catch(() => ({ acc: true, scr: true, mic: true })),
    api.invoke("secrets:list").catch(() => []),
    api.invoke("agent:fireworks"),
    loadDevices(),
    api.invoke("update:state").catch(() => null),
  ]);
  up = upState;
  claudeInstalled = route.claudeInstalled;
  S.os = env.platform === "darwin" ? "mac" : "win";
  S.gpu = !!env.gpu;
  S.perm.ax = !!perms.acc; S.perm.screen = !!perms.scr; S.perm.mic = !!perms.mic;
  if (settings) readSettings(settings);
  readSecrets(secrets);
  setLook(S.prof.look, true);
  render("root", false); setTitle("root", true); backSlot(false, true);
  showSheet();
  q("[data-go]", viewEl("root"))?.focus({ preventScroll: true });
  // 保存してあるキーを裏で確かめ直す（使えなくなったキーを見せる）
  CONNS.filter((c) => S.keys[c].st === "ok").forEach((c) => testKey(c, true));
  readUsage();
  api.on("update:state", onUpdate);
  api.on("agent:fireworksIssue", (issue) => {
    const k = S.keys.fw;
    if (k.st === "unset" || k.st === "testing" || (!issue && !k.accountIssue)) return;
    Object.assign(k, { st: issue ? "failed" : "ok", accountIssue: issue, ms: null });
    if (S.keyForm !== "fw" && !S.addOpen) keyChanged("fw");
  });
  api.on("secrets:changed", (list) => {
    readSecrets(list); readUsage();
    if (S.view === "secret" && !S.secForm && !S.delArm) render("secret");
    if (S.view === "root") render("root");
  });
  api.on("settings:changed", (s) => {
    const old = fw();
    if (!Object.keys(pending).length) base = s;
    applyTheme(s);
    if (old.label === fw().label && old.modelName === fw().modelName) return;
    if (S.view === "char" && !S.addOpen) rerenderTier();
    if (S.view === "root" || (S.view === "conn" && !S.keyForm)) render(S.view);
  });
}

// ---------- 画面写しの状態（?state=） ----------
const STATES = ["root", "call", "call-nogpu", "conn", "conn-unset", "conn-failed", "perm", "perm-mac", "secret", "secret-add", "char", "char-tier", "char-add", "char-addsaved", "char-drag", "char-skip", "char-failed", "char-pc", "char-look"];
async function preset(v) {
  S = fixture();
  up = fixtureUp(UP_STATE || "current");
  upChecking = UP_STATE === "checking";
  const [b, mod] = v.split("-");
  if (mod === "nogpu") { S.gpu = false; S.call.stt = "nano"; }
  if (mod === "unset") { Object.assign(S.keys.fw, { st: "unset", tail: "", ms: null }); S.keyForm = "fw"; }
  if (mod === "failed") { S.keys.fw.st = "failed"; S.failOn = "fw"; }
  if (mod === "mac") { S.os = "mac"; S.call.stt = "nano"; }
  if (mod === "add" && b === "secret") S.secForm = "key";
  if (mod === "tier") S.tier = "heavy";
  if (mod === "add" && b === "char") { S.addOpen = true; S.add = { a: "cx", c: "oa" }; }
  if (mod === "addsaved") { S.tier = "light"; S.addOpen = true; S.add = { a: "oc", c: "or" }; }
  if (mod === "skip") { S.usage.an = 92; S.tier = "heavy"; }
  if (mod === "pc") S.tier = "pc";
  setLook(mod === "look" ? "amber" : S.prof.look, true);
  if (mod === "look") S.prof.look = "amber";
  render("root", false); setTitle("root", true); backSlot(false, true);
  if (b !== "root") await go(b, { instant: true });
  if (mod === "drag") {
    const lis = qa(".st-cand", viewEl("char"));
    lis[1].classList.add("is-lift"); ui.animate(lis[1], { scale: ui.num("--press-lift"), y: -ui.num("--sp-6") }, { duration: 0 });
    ui.animate(lis[0], { y: ui.num("--sp-6") + ui.num("--sp-2") }, { duration: 0 });
  }
  if (mod === "unset") requestAnimationFrame(() => q("[data-kin]", viewEl("conn"))?.focus({ preventScroll: true }));
}

if (SHOT && STATES.includes(STATE)) preset(STATE);
else boot();
