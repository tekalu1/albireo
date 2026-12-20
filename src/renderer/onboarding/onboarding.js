import { loadFast, saveFast, verifyFast } from "../fast.js";
// Albireo のオンボーディング（初回の起動）。持ち主：単位 F。
// エージェントの節はモック agent-settings 06（はじめての画面）の写し。中身は本物の IPC。
// 流れ：あいさつ → エージェント（7 つから 1 つ選び、状態・キー・モデルを決めて［つなぐ］。確かめると、キャラが目を覚ます）
//       → 名前・声・見た目 → 操作の権限（同意）→ キャラが右下の星に収まり、窓が閉じて始まる。
// - つないだ 1 つを設定の agents に書き、並び（routing.list）をその 1 つにする（仕事ごとに分けない）。予備は設定の窓で足す。
// - Pleiad Agent のキーは secrets:test で「キー → モデルの応答」の 2 段で確かめ、通ったら secrets:set で保存する（safeStorage）。
//   ログインのエージェントとカスタムの接続先は agent:test で本体の接続試験を通す。キーの値・末尾は画面に出さない。ログにも出さない。
// - ダウンロードは onboarding:downloads（C・D の口を F が束ねたもの）。「はじめる」の後に裏で始める。
// - ?state=again：2 回目の起動で使えるエージェントが無いとき（O-22）。ほかの ?state= は画面写し用（保存しない）。
// 秒・px は書かない（tokens.css と tokens.onboarding.css から読む。tools/lint-ui.py）。
// エージェント・接続先の表・アイコン・状態の行・色の丸・言葉（pt.*）は設定と共通（foundation/setup/parts.js）。
import { previewVoice } from "../voice/preview";
import {
  addIcons, brandIcon, esc, stat, spin, prefs, wirePrefs, looks, wireLooks, applyLanguage, platformKey,
  PROV, CONNS, CUSTOM, PA, AGENT_NAME, AGENT_IDS, AGENT_KIND, AGENT_ICON, isCustomConn, connName as connNameOf, connIcon, hostOf,
  idOf, entryName, entryOf, profileOf, modelText, mark, agentMark, cliState, cliWord, cliLine, cliBtn, keyLine, stoppedText,
  verifyCli, verifyKey, verifySaved, testAgent, cachedModels, loadModels, startLogin, cancelLogin,
  LOGIN_ONLY, AGENT_CONNS, AGENT_API, viaConn,
} from "../foundation/setup/parts.js";
import { progressFromState, sanitizeProgress, nextDisabled } from "./progress.js";
import { createEnroll } from "../foundation/setup/voice-enroll.js";

const A = window.Albireo, ui = A.ui, P = ui.params;
const api = window.albireo;
const $ = (id) => document.getElementById(id);
const qa = (s, r = document) => [...r.querySelectorAll(s)];
const q = (s, r = document) => r.querySelector(s);
const t = (k) => A.i18n.t(k);
const f = (k, v = {}) => t(k).replace(/\{(\w+)\}/g, (_, x) => v[x] ?? "");
const wait = (name = "--dur-beat", k = 1) => new Promise((r) => setTimeout(r, ui.sec(name) * 1000 * k));
const SHOT = P.get("state") && P.get("state") !== "again";   // 画面写しの状態（保存しない）

addIcons();

// ---------- 要素 ----------
const ob = $("ob"), side = $("side"), flow = $("flow"), body = $("body"), live = $("live");
const cap = $("cap"), plate = $("plate"), charEl = $("char"), spark = $("spark");
const steps = $("steps"), ind = $("step-ind"), ring = $("ring");
const back = $("back"), next = $("next"), agree = $("agree");
const res = $("res"), orb = $("orb"), bubble = $("bubble"), bcap = $("bcap"), deskbg = $("deskbg");
const panes = { agent: $("p-agent"), char: $("p-char"), trust: $("p-trust") };
const ORDER = ["agent", "char", "trust"];
const STEP_IC = { agent: "plug", char: "star", trust: "shield" };
const listEl = $("agents"), addp = $("addp"), obp = $("obp");

ui.mount();
document.querySelectorAll(".steps .st").forEach((b) => ui.bind(b, { scale: ui.num("--press-chip") }));

const ch = A.createCharacter($("cv"), { state: "off", pointerTarget: charEl });
const cho = A.createCharacter($("cvo"), { state: "on", pointerTarget: orb });
const wv = ui.wave($("wave"));
const shGo = ui.shine($("go")), shAgree = ui.shine(agree);
shGo.set({ color: "--c-ai", hi: "--c-ai-hi", gl: 1, gp: 8 }); shGo.speed(1.4);
shAgree.set({ color: "--c-ai", hi: "--c-ai-hi", gl: 1, gp: 8 }); shAgree.speed(1.4);

// ---------- 状態 ----------
const dlRow = () => ({ items: [], got: {}, s: "wait" });
const rand4 = () => { const b = new Uint8Array(2); crypto.getRandomValues(b); return [...b].map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase(); };
/** 欄（選ぶときも、編集のときも同じ）。a・c・m：エージェント・接続先・モデル。key・name・url：入れている値（確かめた後は空にする） */
// c：Pleiad Agent は接続先（既定 Fireworks）。CLI は空ならログイン（既定）、入っていれば接続先
const panelOf = (a, mode = "add", over = {}) => ({ mode, a, c: a === PA ? "fw" : "", m: "", key: "", name: "", url: "", busy: false, chk: [], chkL: null, err: null, touched: false, ...over });
const S = {
  phase: "hello", step: "agent", seen: new Set(["agent"]), again: false,
  name: "Albireo", voice: "soft", look: "gold",
  // entry：つないだ組（{ a, c, m, st: ok|stopped, issue }）。open：欄を開いている。panel：欄の中身
  entry: null, open: true, panel: panelOf("cc"),
  // conns：Pleiad Agent の接続先ごとのキーの状態（{ st: ok|unset, ms }。末尾は持たない）。custom：カスタムの接続先（鍵の名前 → 名前・URL）
  // cli：CLI のエージェントの状態（agent:cli。届くまでは null）。pending：ログイン・状態の確認を待っているエージェント
  conns: {}, custom: {}, cli: null, pending: {},
  dl: { stt: dlRow(), op: dlRow() }, dlOn: false,
  mac: { acc: "no", scr: "no", mic: "no" },
  os: "win", gpu: "nvidia",
  run: 0, speech: null, woke: false, preview: false,
  voiceOk: false,   // 自分の声を覚えてある（voice:profile。覚えなくても始められる）
  settings: null,
};
const osKey = (k) => platformKey(k, S.os === "mac");

// ---------- エージェント・接続先の見え方 ----------
const cliOf = (a) => (S.cli ? S.cli[AGENT_KIND[a]] : undefined);
const cliSt = (a) => cliState(cliOf(a), S.pending[a] || "");
const connName = (c) => connNameOf(c, S.custom);
const keyOf = (c) => (S.conns[c] ??= { st: "unset", ms: null });
const hasKey = (c) => c !== CUSTOM && keyOf(c).st !== "unset";
const connSub = (c) => {
  const k = keyOf(c);
  return k.st === "stopped" ? stoppedText(k.issue, connName(c)) : t(hasKey(c) ? "pt.conn.ok.sub" : "pt.conn.unset.sub");
};
const connected = () => S.entry?.st === "ok";
const newCustomRef = () => { let c; do { c = `CUSTOM_${rand4()}_API_KEY`; } while (S.custom[c]); return c; };
/** 初めの選択：Claude Code にログインしていれば Claude Code、無ければ Pleiad Agent（Fireworks）。CLI の状態が届く前は Claude Code */
const defaultAgent = () => (["on", "checking"].includes(cliSt("cc")) ? "cc" : PA);
/** 設定から、カスタムの接続先（鍵の名前 → 名前・URL）を読む */
function readCustom(s) {
  S.custom = {};
  for (const p of s?.agents || []) {
    const e = entryOf(p);
    if (e && viaConn(e) && isCustomConn(e.c)) S.custom[e.c] = { name: p.name || hostOf(p.baseUrl) || t("pt.conn.custom"), url: p.baseUrl || "" };
  }
}
/** 保存してあるキー（名前だけ。値も末尾も画面に来ない） */
function readSecrets(list) {
  for (const c of [...CONNS, ...Object.keys(S.custom)]) {
    const name = PROV[c]?.secret || c;
    keyOf(c).st = list.some((x) => x.name === name) ? "ok" : "unset";
  }
}

// ---------- 話す（字幕・声の大きさ・波） ----------
function stopSpeech() { S.speech?.stop(); S.speech = null; ch.setLevel(0); cho.setLevel(0); wv.set(0); }
async function say(text, { el = cap, voice, who = ch } = {}) {
  stopSpeech();
  el.style.opacity = "";
  const c = ui.caption(el, text, { who: "ai" });
  live.textContent = text;
  const meter = { onLevel: (v) => { who.setLevel(v); if (who === ch) wv.set(v, "ai"); }, onWord: (i) => c.light(i) };
  const sp = voice ? previewVoice(text, { voice, speakerId: S.settings?.call?.speakerId, ...meter }) : ui.speak(text, meter);
  S.speech = sp; await sp.done; if (S.speech === sp) S.speech = null;
  who.setLevel(0); wv.set(0);
  return c;
}
const sayNow = (text, el = cap) => { stopSpeech(); el.style.opacity = ""; ui.caption(el, text, { who: "ai" }).all(); };

// ---------- 画面の段（あいさつ・手順・終わり） ----------
const wide = () => innerWidth > ui.num("--sz-flow-w") * 1.5;   // onboarding.css の @media (max-width) と同じ境目
function placeSide(instant) {
  const x = (S.phase === "hello" && wide()) ? ui.num("--sz-flow-w") / 2 : 0;
  if (instant) ui.animate(side, { x }, { duration: 0 }); else ui.move(side, { x }, "glide");
}
function renderPhase(instant = false) {
  ob.dataset.phase = S.phase;
  $("hello").hidden = S.phase !== "hello";
  flow.hidden = S.phase === "hello";
  steps.hidden = S.again;
  placeSide(instant);
}

// ---------- 手順の帯 ----------
function renderSteps(instant = false) {
  const cur = steps.querySelector(`[data-step="${S.step}"]`);
  steps.querySelectorAll(".st").forEach((b) => {
    const k = b.dataset.step, i = ORDER.indexOf(k);
    const done = i < ORDER.indexOf(S.step) || (k === "agent" && connected() && S.step !== "agent");
    if (k === S.step) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current");
    b.setAttribute("aria-disabled", String(!S.seen.has(k)));
    b.toggleAttribute("data-done", !!done);
    const want = done ? "check" : STEP_IC[k], si = b.querySelector(".si");
    if (si.dataset.icon !== want) { si.dataset.icon = want; ui.mount(b); }
  });
  requestAnimationFrame(() => {
    const r = steps.getBoundingClientRect(), c = cur.getBoundingClientRect();
    const kf = { x: c.left - r.left, width: c.width };
    if (instant || !ind.style.width) ui.animate(ind, kf, { duration: 0 }); else ui.move(ind, kf, "slide");
  });
  renderRing();
}

// ---------- ダウンロード（C・D の口を束ねたもの） ----------
// レスポンスを速くする（任意）の「この PC で動かす」も同じ一覧・同じ手順の帯の輪に入れる。
// fast：on（ON・OFF。既定 OFF）・way（local・or・null）・mem（メモリで動かせるか）・dl（none・run・verify・stop・space・ok と受け取った大きさ）
const DK = "or";
let FAST_BYTES = 3e9;   // 画面写し用。起動時に本体の定義を読む
const decisionKey = { st: "unset", ms: null };
const fast = { on: false, way: null, mem: true, dl: { st: "none", got: 0, need: 0 } };
const fastDlOn = () => fast.on && fast.mem && fast.way === "local" && fast.dl.st !== "none";
const rowBytes = (x) => x.items.reduce((a, it) => a + (it.bytes || 0), 0);
const rowGot = (x) => x.items.reduce((a, it) => a + Math.min(it.bytes || 0, x.got[it.id]?.received || 0), 0);
const rowP = (x) => { const b = rowBytes(x); return b ? rowGot(x) / b : (x.s === "ok" ? 1 : 0); };
const gb = (n) => n / 1e9;
function rowState(x) {
  const ps = x.items.map((it) => x.got[it.id]);
  if (ps.some((p) => p?.error)) return "fail";
  if (x.items.length && ps.every((p) => p?.done)) return "ok";
  return S.dlOn ? "run" : "wait";
}
function dlTotal() {
  const fb = fastDlOn() ? FAST_BYTES : 0, fg = fastDlOn() ? fast.dl.got : 0;
  const all = rowBytes(S.dl.stt) + rowBytes(S.dl.op) + fb;
  return all ? (rowGot(S.dl.stt) + rowGot(S.dl.op) + fg) / all : 1;
}
function renderRing() {
  const busy = (S.dlOn && ["stt", "op"].some((k) => S.dl[k].items.length && ["run", "fail"].includes(S.dl[k].s))) || (fastDlOn() && fast.dl.st !== "ok");
  ring.hidden = !busy;
  if (busy) ring.querySelector(".arc").style.strokeDashoffset = String(1 - dlTotal());
}
async function loadDownloads() {
  let items = [];
  try { items = await api.invoke("onboarding:downloads"); } catch { items = []; }
  S.dl = { stt: dlRow(), op: dlRow() };
  for (const it of items) {
    const k = it.owner === "voice" ? "stt" : it.owner === "computer" ? "op" : null;
    if (k) S.dl[k].items.push(it);
  }
}
api.on("onboarding:progress", (p) => {
  for (const k of ["stt", "op"]) {
    const x = S.dl[k];
    if (!x.items.some((it) => it.id === p.id)) continue;
    const it = x.items.find((i) => i.id === p.id);
    if (p.total && !it.bytes) it.bytes = p.total;
    x.got[p.id] = p;
    const was = x.s; x.s = rowState(x);
    if (was !== x.s && x.s === "ok") ui.sfx("tick");
    if (was !== x.s && x.s === "fail") ui.sfx("off");
  }
  renderDl();
});
function startDl(only) {
  S.dlOn = true;
  for (const k of ["stt", "op"]) {
    const x = S.dl[k];
    if (only && only !== k) continue;
    for (const it of x.items) {
      const g = x.got[it.id];
      if (g?.done) continue;
      if (g?.error) delete x.got[it.id];
      if (SHOT) continue;
      api.invoke("onboarding:startDownload", { id: it.id }).catch(() => {});
    }
    if (x.items.length) x.s = rowState(x);
  }
  renderDl();
}

// ---------- 足もと ----------
function setDis(b, dis) { b.setAttribute("aria-disabled", String(dis)); }
function renderFoot() {
  back.hidden = S.again || S.step === "agent";
  const onTrust = S.step === "trust" && !S.again;
  next.hidden = onTrust; agree.hidden = !onTrust;
  next.querySelector(".nl").dataset.i18n = S.again ? "ob.go" : "ob.next"; A.i18n.apply(next);
  setDis(next, nextDisabled({ step: S.step, connected: connected(), name: S.name }));
}

// ---------- エージェントの節（モック agent-settings 06） ----------
// 7 つのエージェントを 2 列で見せ、1 つだけ選ぶ。選んだものに合わせて、ログインの状態か、接続先・キーの欄を出す。モデルは選ぶ欄（一覧・検索・ID）。
// つなぐと欄が閉じて 1 行になり、［編集］か行を押すと同じ欄が開く（［外す］は置かない）。
const selBtn = (kind, label, value, dis) => `<button class="st-sel" type="button" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="obMenu" data-sel="${kind}" data-press data-press-scale="--press-chip" aria-label="${esc(label)}"${dis ? ' aria-disabled="true"' : ""}><span class="v">${esc(value)}</span>${ui.icon("chev-d", "sm")}</button>`;
const sep = '<span class="sep" aria-hidden="true">·</span>';
const newKey = (p) => viaConn(p) && !!p.key.trim();
const isNewCustom = (p) => viaConn(p) && p.c === CUSTOM;
const panelEntry = (p) => (viaConn(p) ? { a: p.a, c: p.c, m: p.m } : { a: p.a, m: p.m });
const checkList = (p) => (p.a === PA && newKey(p) && !isCustomConn(p.c) ? ["ob.chk.key", "ob.chk.model"] : ["ob.chk.model"]);
/** 確かめの段の名前（確かめた後はキーの欄を空にするので、確かめたときの段を覚えておく） */
const checkLabels = (p) => p.chkL || checkList(p);
/** 選ぶ行の 1 語（ログイン中・未ログイン …。Pleiad Agent は今選んでいる接続先のキーの状態） */
function agentWord(a) {
  if (a !== PA) return cliWord(cliSt(a));
  const c = S.panel.a === PA ? S.panel.c : "fw";
  return connSub(c);
}
function errText(p) {
  const e = panelEntry(p);
  if (p.err === "model") return f("ob.err.model", { model: modelText(e) || (p.a === PA ? modelText({ a: PA, c: p.c, m: PROV[p.c]?.test || "" }) : "") || t("pt.model.def") });
  if (p.err === "shape") return f("pt.err.shape", { agent: AGENT_NAME[p.a], api: t(({ cc: "pt.api.name.messages", cx: "pt.api.name.responses" })[p.a] || "pt.api.name.chat") });
  if (p.err === "net") return f("ob.err.net", { prov: viaConn(p) ? connName(p.c) : AGENT_NAME[p.a] });
  if (p.err === "login") return f("ob.err.login", { agent: AGENT_NAME[p.a] });
  if (p.err === "notInstalled") return f(osKey("ob.err.notInstalled"), { agent: AGENT_NAME[p.a] });
  if (p.err === "gone") return t("ob.err.gone");
  if (p.err === "save") return t("ob.err.save");
  if (p.err === "unreadable") return t("ob.err.unreadable");
  return t("ob.err.key");
}
function choiceHTML(a) {
  const on = a === S.panel.a;
  return `<button class="st-choice" type="button" role="radio" data-v="${a}" aria-checked="${on}" tabindex="${on ? 0 : -1}" data-press data-press-scale="--press-row"><span class="mk">${brandIcon(AGENT_ICON[a])}</span><span class="tx"><span class="lb">${esc(AGENT_NAME[a])}</span><span class="sub">${esc(agentWord(a))}</span></span><span class="ck">${ui.icon("check")}</span></button>`;
}
/** 接続先を選ぶ行（設定と同じ）。CLI は「ログイン（既定）」か接続先。ログインだけの CLI は選べず、理由を 1 行 */
function connTop(p) {
  const only = LOGIN_ONLY[p.a];
  const v = !viaConn(p) ? t("pt.conn.login") : p.c === CUSTOM ? t("pt.conn.custom") : connName(p.c);
  return `<div class="kf-top"><span class="kl">${esc(t("ob.f.conn"))}</span>${selBtn("conn", t("ob.f.conn"), v, !!only)}</div>`
    + (only ? `<p class="ag-why">${esc(t(only))}</p>` : "");
}
/** CLI のエージェント（ログイン）：接続先・状態の行と、要るときだけのボタン（［ログイン］［ログインし直す］［やめる］［インストール］［状態を確認］） */
function loginKf(a) {
  const st = cliSt(a);
  return `<div class="kf">${connTop(S.panel)}<div class="kf-top">${cliLine(st, cliOf(a)?.login?.account)}${cliBtn(st, a)}</div></div>`;
}
/** キーの接続先（Pleiad Agent・接続先を選んだ CLI）：接続先・状態の行・（カスタムなら名前と URL）・キー */
function paKf(p) {
  const c = p.c, custom = isCustomConn(c), k = keyOf(c), saved = !isNewCustom(p) && hasKey(c);
  const stopped = k.st === "stopped" ? k : S.entry?.st === "stopped" && viaConn(S.entry) && S.entry.c === c ? { st: "stopped", issue: S.entry.issue } : null;
  let h = `<div class="kf">${connTop(p)}`;
  if (p.a !== PA && cliSt(p.a) === "missing") h += `<div class="kf-top">${cliLine("missing")}${cliBtn("missing", p.a)}</div>`;
  h += isNewCustom(p) ? "" : keyLine(stopped || k, connName(c));
  if (custom) {
    h += `<div class="kf-top"><label class="kl" for="ob-name">${esc(t("ob.f.name"))}</label></div><input class="ui-field" id="ob-name" type="text" data-f="name" value="${esc(p.name)}" autocomplete="off" spellcheck="false">`;
    h += `<div class="kf-top"><label class="kl" for="ob-url">${esc(t("ob.f.url"))}</label></div><input class="ui-field mono" id="ob-url" type="url" data-f="url" value="${esc(p.url)}" placeholder="https://llm.example.com/v1" autocomplete="off" spellcheck="false">`;
  }
  const link = custom ? "" : `<a class="lnk" href="${esc(PROV[c].url)}" target="_blank" rel="noopener" data-press data-press-scale="--press-chip">${esc(t("pt.key.make"))}${ui.icon("external", "sm")}</a>`;
  h += `<div class="kf-top"><label class="kl" for="ob-key">${esc(t("ob.f.key"))}</label>${link}</div>`;
  h += `<div class="kf-row"><div class="ui-field keyf"><input id="ob-key" type="password" data-f="key" value="${esc(p.key)}" placeholder="${esc(t(saved ? "pt.key.keep" : "ob.key.ph"))}" autocomplete="off" spellcheck="false"><button class="ui-btn paste" data-size="sm" data-icon="paste" type="button" data-tip aria-label="${esc(t("ob.key.paste"))}"></button></div></div>`;
  return h + `</div>`;
}
const modelKf = (p) => `<div class="kf"><div class="kf-top"><span class="kl">${esc(t("ob.f.model"))}</span>${selBtn("model", t("ob.f.model"), modelText(panelEntry(p)) || t("pt.model.def"))}</div></div>`;
function actsKf(p) {
  const checks = `<ul class="checks" hidden>${checkLabels(p).map((k, i) => `<li data-c="${i}" data-s="wait"><span class="ci"></span><span>${esc(t(k))}</span></li>`).join("")}</ul>`;
  const err = `<p class="err" hidden>${ui.icon("alert", "sm")}<span class="et"></span></p>`;
  const left = p.mode === "edit" ? `<button class="ui-btn tb" type="button" data-act="cancel">${esc(t("ob.cancel"))}</button>` : "";
  return `<div class="kf">${checks}${err}<div class="kf-row end">${left}<button class="ui-btn tb go" type="button" data-variant="pri" data-act="go"><span class="gl"></span></button></div></div>`;
}
function renderPanel() {
  const p = S.panel;
  addp.hidden = !S.open;
  if (!S.open) { obp.innerHTML = ""; return; }
  let h = `<span class="seg-k" id="ob-ag-l">${esc(t("ob.f.agent"))}</span><div class="mk-choices" role="radiogroup" aria-labelledby="ob-ag-l">${AGENT_IDS.map(choiceHTML).join("")}</div>`;
  h += viaConn(p) ? paKf(p) : loginKf(p.a);
  h += modelKf(p);
  h += actsKf(p);
  obp.innerHTML = h;
  ui.mount(obp);
  qa('[data-s="busy"] > .ico', obp).forEach(spin);
  wirePanel();
  syncPanel();
}
function canGo() {
  const p = S.panel;
  if (p.busy) return false;
  if (!viaConn(p)) return cliSt(p.a) === "on";
  if (p.a !== PA && cliSt(p.a) === "missing") return false;
  if (isNewCustom(p)) return !!(p.url.trim() && p.key.trim());
  if (isCustomConn(p.c)) return !!(p.url.trim() && (p.key.trim() || hasKey(p.c)));
  return !!(p.key.trim() || hasKey(p.c));
}
/** 確かめずに保存してよいか（編集で、同じエージェント・接続先のままモデルだけ替えた） */
const sameAsEntry = (p) => p.mode === "edit" && S.entry?.st === "ok" && S.entry.a === p.a && (S.entry.c || "") === (p.c || "") && !isCustomConn(p.c) && !newKey(p);
function goLabel(p) {
  if (p.busy) return t("pt.testing");
  if (p.mode === "edit") return t(newKey(p) ? "ob.save.verify" : "ob.save");
  return t(newKey(p) ? "ob.connect.verify" : "ob.connect");
}
function syncPanel() {
  const p = S.panel; if (!S.open) return;
  const go = q('[data-act="go"]', obp);
  if (go) { setDis(go, !canGo()); q(".gl", go).textContent = goLabel(p); }
  const checks = q(".checks", obp);
  if (checks) {
    const want = checkLabels(p);
    if (checks.children.length !== want.length) checks.innerHTML = want.map((k, i) => `<li data-c="${i}" data-s="wait"><span class="ci"></span><span>${esc(t(k))}</span></li>`).join("");
    checks.hidden = !(p.busy || p.err);
    qa("li", checks).forEach((li, i) => {
      const s = p.chk[i] || "wait"; li.dataset.s = s;
      const ci = q(".ci", li);
      if (ci.dataset.s === s) return;
      ci.dataset.s = s; ci.innerHTML = ui.icon({ ok: "check", run: "spin", bad: "alert", wait: "spin" }[s], "sm");
      ci.__spin?.stop(); ci.__spin = s === "run" ? spin(ci.firstElementChild) : null;
    });
  }
  const err = q(".err", obp);
  if (err) { err.hidden = !p.err; q(".et", err).textContent = p.err ? errText(p) : ""; }
  q(".keyf", obp)?.toggleAttribute("data-bad", p.err === "key");
}
function pickAgent(a) {
  const p = S.panel;
  if (p.busy || a === p.a) return;
  closeMenu(true);
  S.panel = panelOf(a, p.mode, { touched: true });
  renderPanel(); ui.sfx("tick");
  q(`.st-choice[data-v="${a}"]`, obp)?.focus({ preventScroll: true });
}
function wirePanel() {
  const p = S.panel;
  qa(".mk-choices .st-choice", obp).forEach((b) => b.addEventListener("click", () => pickAgent(b.dataset.v)));
  qa(".mk-choices", obp).forEach((g) => g.addEventListener("keydown", (e) => {
    const d = { ArrowDown: 2, ArrowUp: -2, ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return;   // 2 列：上下は 1 段、左右は隣
    const bs = qa(".st-choice", g), i = bs.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const n = bs[(i + d + bs.length) % bs.length];
    n.focus(); pickAgent(n.dataset.v);
  }));
  qa("[data-f]", obp).forEach((inp) => {
    inp.addEventListener("input", () => { p[inp.dataset.f] = inp.value; p.touched = true; p.err = null; p.chkL = null; syncPanel(); });
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); goPanel(); } });
  });
  qa(".paste", obp).forEach((b) => b.addEventListener("click", async () => {
    if (p.busy) return;
    const inp = q('[data-f="key"]', obp);
    try { const v = (await navigator.clipboard.readText()).trim(); if (v && inp) { inp.value = v; p.key = v; p.err = null; ui.sfx("tick"); syncPanel(); } } catch { /* 読めなければ欄に焦点だけ */ }
    inp?.focus({ preventScroll: true });
  }));
  qa(".lnk", obp).forEach((a) => a.addEventListener("click", () => ui.sfx("tick")));
  qa("[data-cli]", obp).forEach((b) => b.addEventListener("click", () => cliAct(b.dataset.cli, b.dataset.a, b)));
  qa(".st-sel", obp).forEach((b) => {
    b.addEventListener("click", () => { if (!p.busy && b.getAttribute("aria-disabled") !== "true") toggleMenu(b); });
    b.addEventListener("keydown", (e) => menuKey(e, b));
  });
  qa('[data-act="go"]', obp).forEach((b) => b.addEventListener("click", () => {
    if (b.getAttribute("aria-disabled") === "true") { if (!p.busy) nudge(); return; }
    goPanel();
  }));
  qa('[data-act="cancel"]', obp).forEach((b) => b.addEventListener("click", () => closeEdit()));
}
/** 押せないボタンを押した：足りないもの（キーの欄・ログインのボタン）に目を向ける */
function nudge() {
  const p = S.panel;
  const el = viaConn(p) ? q('[data-f="url"]', obp)?.value.trim() === "" ? q('[data-f="url"]', obp) : q('[data-f="key"]', obp) : q("[data-cli]", obp);
  if (!el) return;
  ui.bulge(el.closest(".keyf") || el, 1.04);
  el.focus({ preventScroll: true });
}
function focusFirst() {
  (q('.st-choice[aria-checked="true"]', obp) || q("[data-f]", obp))?.focus({ preventScroll: true });
}

// ---------- つないだ行（設定の並びの 1 行と同じ中身） ----------
function rowLine(e) {
  if (!viaConn(e)) return cliLine(cliSt(e.a), cliOf(e.a)?.login?.account);
  return keyLine(e.st === "stopped" ? { st: "stopped", issue: e.issue } : keyOf(e.c), connName(e.c));
}
function renderList() {
  const e = S.entry, show = !!e && !S.open;
  listEl.hidden = !show;
  if (!show) { listEl.innerHTML = ""; return; }
  listEl.innerHTML = `<div class="ag" data-act="row">${agentMark(e.a)}<span class="tx"><span class="nm">${esc(entryName(e, S.custom))}</span><span class="md">${esc(modelText(e) || t("pt.model.def"))}</span></span>
    <span class="act"><button class="ui-btn tb" data-size="sm" type="button" data-act="edit">${esc(t("ob.edit"))}</button></span><div class="ag-st">${rowLine(e)}</div></div>`;
  ui.mount(listEl);
  qa('[data-s="busy"] > .ico', listEl).forEach(spin);
  q('[data-act="row"]', listEl).addEventListener("click", () => openEdit());
}
function renderAgents() {
  $("agent-h").textContent = t(S.again ? "ob.again.h" : "ob.agent.h");
  renderList();
  renderPanel();
  renderFast();
  renderFoot();
}

// ---------- レスポンスを速くする（任意）。つないだ後に出す。OFF のまま［次へ］で進める ----------
// 設定 › エージェントの「レスポンスを速くする」と同じ言葉・同じ並び（スイッチ → やり方 2 つ → 選んだやり方の行）。
// この PC で動かす：ダウンロード（行は操作の権限の「ダウンロード」と同じ .dl）。対応する GPU があるときに選べる。
// OpenRouter で動かす：キーの欄（エージェントのキーの欄と同じ部品）。Pleiad Agent · OpenRouter でつないだ人は同じキー
const fastBlk = $("fast"), fastg = $("fastg");
const dk = { open: false, key: "", busy: false, err: null };
const fastShow = () => connected() && !S.open;
const orShared = () => connected() && viaConn(S.entry) && S.entry.c === DK;
const WHERE_KEY = { nvidia: "ob.fast.gpu", metal: "ob.fast.mac", none: "ob.fast.cpu" };
const fastLocalSub = () => {
  if (fast.accelerator === "cpu") return t(api.platform === "darwin" ? "ob.fast.macUnavailable" : "ob.fast.cpu");
  return fast.mem ? `${f("ob.fast.size", { b: (FAST_BYTES / 1e9).toFixed(1) })} · ${t(WHERE_KEY[fast.accelerator || S.gpu] || "ob.fast.cpu")}` : t(osKey("ob.fast.mem"));
};
const wayChoice = (v, lb, sub, dis = false) => `<button class="st-choice" type="button" role="radio" data-way="${v}" aria-checked="${fast.way === v}" tabindex="${fast.way === v ? 0 : -1}" data-press data-press-scale="--press-row"${dis ? ' aria-disabled="true"' : ""}><span class="tx"><span class="lb">${esc(lb)}</span>${sub ? `<span class="sub">${esc(sub)}</span>` : ""}</span><span class="ck">${ui.icon("check")}</span></button>`;
const gb1 = (n) => (n / 1e9).toFixed(1);
/** ダウンロードの行（操作の権限の .dl と同じ部品・同じ言葉）。at：agent はやり方のすぐ下、trust は操作の権限の一覧の 3 行目 */
function fastDlHTML(at) {
  const d = fast.dl, p = Math.min(1, d.got / FAST_BYTES), b = gb1(FAST_BYTES);
  const s = d.st === "ok" ? "ok" : ["stop", "space", "checksum", "memory"].includes(d.st) ? "fail" : "run";
  const retry = (k) => `<button class="ui-btn tb" type="button" data-size="sm" data-act="fresume"><span>${esc(t(k))}</span></button>`;
  let rt = "";
  if (d.st === "run") rt = `<span>${f("ob.dl.size", { a: gb1(d.got), b })}</span>`;
  else if (d.st === "verify") rt = `<span class="run">${ui.icon("spin", "sm")}</span><span>${t("ob.dl.verify")}</span>`;
  else if (d.st === "ok") rt = `<span class="ok">${ui.icon("check", "sm")}</span><span>${t("ob.dl.ok")}</span>`;
  else if (d.st === "stop") rt = `<span>${ui.icon("alert", "sm")}</span><span>${t("ob.fast.stop")}</span>${retry("ob.fast.resume")}`;
  else if (d.st === "checksum") rt = `<span>${ui.icon("alert", "sm")}</span><span>${t("ob.dl.fail")}</span>${retry("ob.dl.retry")}`;
  else if (d.st === "space") rt = `<span>${ui.icon("alert", "sm")}</span><span>${f("ob.fast.space", { n: gb1(d.need) })}</span>${retry("ob.dl.retry")}`;
  else if (d.st === "memory") rt = `<span>${ui.icon("alert", "sm")}</span><span>${t(osKey("ob.fast.mem"))}</span>`;
  // 2 行目：操作の権限ではほかの行と同じ「大きさ · 動く場所」。やり方の下では、止まったときだけ受け取った分
  const sub = at === "trust" ? fastLocalSub() : d.st === "stop" ? f("ob.dl.size", { a: gb1(d.got), b }) : "";
  const lb = at === "trust" ? t("ob.fast.name") : t("ob.dl.h");
  return `<div class="dl fast-dl" data-at="${at}" data-s="${s}" data-fdl="${d.st}"><span class="ic" data-icon="${at === "trust" ? "gauge" : "download"}"></span><span class="tx"><span class="lb">${esc(lb)}</span>${sub ? `<span class="sub">${esc(sub)}</span>` : ""}</span><span class="rt">${rt}</span><span class="bar"><i></i></span></div>`;
}
function orRowHTML() {
  const k = decisionKey, ok = k.st === "ok";
  let h = `<div class="ag dk" data-act="dkrow">${mark(DK)}<span class="tx"><span class="nm">${esc(connName(DK))}</span></span>`;
  h += `<span class="act">${ok || dk.open ? "" : `<button class="ui-btn tb" data-size="sm" type="button" data-act="dkopen">${esc(t("ob.dk.add"))}</button>`}</span>`;
  if (ok || !dk.open) h += `<div class="ag-st">${keyLine(k, connName(DK))}</div>`;
  if (dk.open) {
    h += `<div class="kf"><div class="kf-top"><label class="kl" for="ob-dk">${esc(t("ob.f.key"))}</label><a class="lnk" href="${esc(PROV[DK].url)}" target="_blank" rel="noopener" data-press data-press-scale="--press-chip">${esc(t("pt.key.make"))}${ui.icon("external", "sm")}</a></div>`
      + `<div class="kf-row"><div class="ui-field keyf"${dk.err ? " data-bad" : ""}><input id="ob-dk" type="password" value="${esc(dk.key)}" placeholder="${esc(t("ob.key.ph"))}" autocomplete="off" spellcheck="false"><button class="ui-btn paste" data-size="sm" data-icon="paste" type="button" data-tip aria-label="${esc(t("ob.key.paste"))}"></button></div></div>`
      + `<p class="err"${dk.err ? "" : " hidden"}>${ui.icon("alert", "sm")}<span class="et">${esc(dk.err === "net" ? f("ob.err.net", { prov: connName(DK) }) : dk.err === "save" ? t("ob.err.save") : dk.err ? t("ob.err.key") : "")}</span></p>`
      + `<div class="kf-row end"><button class="ui-btn tb" type="button" data-act="dkcancel">${esc(t("ob.cancel"))}</button><button class="ui-btn tb go" type="button" data-variant="pri" data-act="dksave"${dk.key.trim() && !dk.busy ? "" : ' aria-disabled="true"'}><span class="gl">${esc(t(dk.busy ? "pt.testing" : "ob.save.verify"))}</span></button></div></div>`;
  }
  return h + `</div>`;
}
function fastHTML() {
  let h = `<div class="b-setrow fsw"><span class="tx"><span class="lb">${esc(t("ob.fast.h"))}</span><span class="sub">${esc(t("ob.fast.sub"))}</span></span><button class="ui-switch" type="button" role="switch" aria-checked="${fast.on}" aria-label="${esc(t("ob.fast.name"))}" data-fsw></button></div>`;
  if (fast.on) {
    h += `<div class="fways" role="radiogroup" aria-label="${esc(t("ob.fast.name"))}">`
      + wayChoice("local", t(osKey("ob.fast.local")), fastLocalSub(), !fast.mem)
      + (fast.mem && fast.way === "local" && fast.dl.st !== "none" ? fastDlHTML("agent") : "")
      + wayChoice("or", t("ob.fast.or"), orShared() ? t("ob.fast.or.shared") : "")
      + (fast.way === "or" ? orRowHTML() : "")
      + `</div>`;
  }
  return h;
}
/** grow：まとまりの高さを寄せる（ON・OFF・やり方を替えた） */
function renderFast({ grow = false } = {}) {
  const show = fastShow();
  fastBlk.hidden = !show;
  if (!show) { fastg.innerHTML = ""; return; }
  const h0 = fastg.offsetHeight;
  fastg.innerHTML = fastHTML();
  ui.mount(fastg);
  qa(".fast-dl", fastg).forEach(paintFastDl);
  wireFast();
  if (grow && !ui.reduce) {
    const h1 = fastg.offsetHeight;
    if (h1 !== h0) {
      fastg.style.overflow = "hidden";
      ui.animate(fastg, { height: h0 }, { duration: 0 });
      ui.move(fastg, { height: h1 }, "morph", "--dur-base").then(() => { fastg.style.height = ""; fastg.style.overflow = ""; });
      if (h1 > h0) qa(".fways > *", fastg).forEach((x) => { ui.animate(x, { opacity: 0 }, { duration: 0 }); ui.fade(x, { opacity: 1 }, "--dur-base"); });
    }
  }
}
/** .dl の棒と回る印（操作の権限の renderDl と同じ動き） */
function paintFastDl(row) {
  row.querySelector(".bar i").style.setProperty("--dl", String(Math.min(1, fast.dl.got / FAST_BYTES)));
  spinIn(row);
  q('[data-act="fresume"]', row)?.addEventListener("click", () => { ui.sfx("tick"); startFastDl(); });
}
/** ダウンロードの行だけ直す（やり方の下と、操作の権限の一覧の両方）。状態が変わったら行を描き直す */
function syncFastDl() {
  qa(".fast-dl").forEach((row) => {
    if (row.dataset.fdl !== fast.dl.st) {
      const at = row.dataset.at;
      row.outerHTML = fastDlHTML(at);
      const nr = q(`.fast-dl[data-at="${at}"]`); ui.mount(nr); paintFastDl(nr);
      if (fast.dl.st === "ok") ui.bulge(q(".rt", nr), 1.08);
      return;
    }
    row.querySelector(".bar i").style.setProperty("--dl", String(Math.min(1, fast.dl.got / FAST_BYTES)));
    const rt = q(".rt > span", row);
    if (fast.dl.st === "run" && rt) rt.textContent = f("ob.dl.size", { a: gb1(fast.dl.got), b: gb1(FAST_BYTES) });
  });
  renderRing();
}
function wireFast() {
  const s = q("[data-fsw]", fastg);
  if (s) {
    const toggle = ui.switchEl(s, (on) => {
      toggle.set(fast.on, true);
      setFast(on);
    });
  }
  const ways = q(".fways", fastg);
  if (ways) {
    qa(".st-choice", ways).forEach((b) => b.addEventListener("click", () => pickWay(b)));
    if (!q('.st-choice[aria-checked="true"]', ways)) { const b = q('.st-choice:not([aria-disabled="true"])', ways); if (b) b.tabIndex = 0; }
    ways.addEventListener("keydown", (e) => {
      if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key) || !e.target.matches(".st-choice")) return;
      const bs = qa('.st-choice:not([aria-disabled="true"])', ways), i = bs.indexOf(document.activeElement);
      if (i < 0) return;
      e.preventDefault();
      const n = bs[(i + (e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : bs.length - 1)) % bs.length];
      n.focus(); pickWay(n);
    });
  }
  wireDk();
}
/** ON にしたときは、すぐ使えるやり方を選んでおく（キーがある → OpenRouter、ダウンロード済み → この PC）。OFF にしたらダウンロードを止める（続きから取れる） */
async function checkDecisionKey() {
  if (SHOT || decisionKey.st === "unset") return;
  const r = await verifyFast();
  Object.assign(decisionKey, { st: r.ok ? "ok" : r.issue ? "stopped" : "failed", issue: r.issue, ms: r.ms });
  if (connected() && !dk.open) renderFast();
}
async function setFast(on) {
  let way = fast.way;
  if (on && !way) way = decisionKey.st === "ok" ? "or" : fast.dl.st === "ok" && fast.mem ? "local" : null;
  if (!SHOT && !await saveFast({ on, way })) return;
  Object.assign(fast, { on, way });
  if (on && way === "or") checkDecisionKey();
  if (!on) { dk.open = false; if (fast.dl.st === "run") fast.dl.st = "stop"; }
  if (on && fast.mem && fast.way === "local" && !["run", "verify", "ok"].includes(fast.dl.st)) startFastDl();
  renderFast({ grow: true });
  renderRing();
  q("[data-fsw]", fastg)?.focus({ preventScroll: true });
}
/** やり方を選ぶ。この PC で動かす → そのままダウンロードを始める。OpenRouter → キーが無ければ欄を開く */
async function pickWay(b) {
  const v = b.dataset.way;
  if (b.getAttribute("aria-disabled") === "true" || fast.way === v) return;
  if (!SHOT && !await saveFast({ on: fast.on, way: v })) return;
  if (fast.way === "local" && fast.dl.st === "run") fast.dl.st = "stop";
  if (v === "or") checkDecisionKey();
  fast.way = v; ui.sfx("tick");
  dk.open = v === "or" && decisionKey.st !== "ok"; dk.err = null; dk.key = "";
  if (v === "local" && !["ok", "run", "verify"].includes(fast.dl.st)) fast.dl.st = "run";
  renderFast({ grow: true });
  const ck = q(`.st-choice[data-way="${v}"] .ck`, fastg);
  if (ck && !ui.reduce) { ui.animate(ck, { opacity: 0, scale: .5 }, { duration: 0 }); ui.move(ck, { opacity: 1, scale: 1 }, "pop"); }
  if (v === "local" && fast.dl.st === "run") startFastDl();
  if (dk.open) q("#ob-dk", fastg)?.focus({ preventScroll: true });
  else q(`.st-choice[data-way="${v}"]`, fastg)?.focus({ preventScroll: true });
  renderTrust();
  // 開いた欄・行が下に隠れないように、伸びきってから見える所まで送る
  wait("--dur-base").then(() => q(".fways > :last-child", fastg)?.scrollIntoView({ block: "nearest", behavior: ui.reduce ? "auto" : "smooth" }));
}
/** ダウンロード（画面写しでは見本の速さで進める。本体は onboarding:progress で進みを受け取る） */
let fastRun = 0;
async function startFastDl() {
  const d = fast.dl, id = ++fastRun, alive = () => id === fastRun && fast.on && fast.way === "local";
  d.st = "run"; d.need = 0;
  syncFastDl();
  if (!SHOT) { api.invoke("onboarding:startDownload", { id: "fast" }).catch(() => {}); return; }
  const step = FAST_BYTES / 48;
  while (alive() && d.st === "run" && d.got < FAST_BYTES) {
    await wait("--dur-fast");
    if (!alive() || d.st !== "run") return;
    d.got = Math.min(FAST_BYTES, d.got + step);
    syncFastDl();
  }
  if (!alive() || d.st !== "run") return;
  d.st = "verify"; syncFastDl();
  await wait("--dur-beat", 2);
  if (!alive()) return;
  d.st = "ok"; syncFastDl(); ui.sfx("tick");
}
function wireDk() {
  const row = q(".ag.dk", fastg);
  if (!row) return;
  row.addEventListener("click", (e) => { if (e.target.closest("button, a, input")) return; if (!dk.open && decisionKey.st !== "ok") openDk(); });
  q('[data-act="dkopen"]', fastg)?.addEventListener("click", () => openDk());
  q('[data-act="dkcancel"]', fastg)?.addEventListener("click", () => closeDk());
  q('[data-act="dksave"]', fastg)?.addEventListener("click", (e) => { if (e.currentTarget.getAttribute("aria-disabled") !== "true") saveDk(); });
  const inp = q("#ob-dk", fastg);
  if (inp) {
    inp.addEventListener("input", () => {
      dk.key = inp.value; dk.err = null;
      setDis(q('[data-act="dksave"]', fastg), !dk.key.trim());
      q(".keyf", fastg).removeAttribute("data-bad"); q(".err", fastg).hidden = true;
    });
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); if (dk.key.trim()) saveDk(); } if (e.key === "Escape") { e.stopPropagation(); closeDk(); } });
  }
  q(".paste", fastg)?.addEventListener("click", async () => {
    try { const v = (await navigator.clipboard.readText()).trim(); if (v && inp) { inp.value = v; dk.key = v; dk.err = null; ui.sfx("tick"); setDis(q('[data-act="dksave"]', fastg), false); } } catch { /* 読めなければ欄に焦点だけ */ }
    inp?.focus({ preventScroll: true });
  });
}
async function openDk({ instant = false } = {}) {
  dk.open = true; dk.err = null; dk.key = "";
  renderFast();
  const kf = q(".ag.dk > .kf", fastg);
  if (!instant && kf && !ui.reduce) {
    const h = kf.offsetHeight;
    ui.animate(kf, { height: 0, opacity: 0 }, { duration: 0 });
    await ui.move(kf, { height: h, opacity: 1 }, "morph", "--dur-base");
    kf.style.height = "";
  }
  if (!instant) { ui.sfx("tick"); q("#ob-dk", fastg)?.focus({ preventScroll: true }); }
}
async function closeDk() {
  const kf = q(".ag.dk > .kf", fastg);
  if (kf && !ui.reduce) await ui.move(kf, { height: 0, opacity: 0 }, "morph", "--dur-fast");
  dk.open = false; dk.key = ""; dk.err = null;
  renderFast(); ui.sfx("tick");
  q('[data-act="dkopen"]', fastg)?.focus({ preventScroll: true });
}
// 確かめて保存（OpenRouter のキー → 判断の口の応答）。画面写しは打った値で決める（bad → キーが違います）
async function saveDk() {
  const value = dk.key.trim(); if (!value || dk.busy) return;
  dk.busy = true;
  const go = q('[data-act="dksave"]', fastg);
  setDis(go, true); q(".gl", go).textContent = t("pt.testing");
  q("#ob-dk", fastg).readOnly = true;
  live.textContent = t("pt.testing");
  let r;
  if (SHOT) { await wait("--dur-ob-check", 2); r = /bad/i.test(value) ? { ok: false, error: "key" } : { ok: true, ms: 380 }; }
  else r = await verifyFast(value);
  dk.busy = false; dk.key = "";   // 値を画面に残さない
  if (r.issue) {
    Object.assign(decisionKey, { st: "stopped", issue: r.issue });
    dk.open = false; renderFast(); return;
  }
  if (!r.ok) {
    dk.err = r.error || "key";
    renderFast(); ui.sfx("off");
    const box = q(".keyf", fastg), a2 = ui.num("--sz-shake");
    if (box && !ui.reduce) ui.animate(box, { x: [0, -a2, a2, -a2 * .6, a2 * .6, 0] }, { duration: ui.sec("--dur-slow") });
    live.textContent = r.error === "net" ? f("ob.err.net", { prov: connName(DK) }) : r.error === "save" ? t("ob.err.save") : t("ob.err.key");
    q("#ob-dk", fastg)?.focus({ preventScroll: true });
    return;
  }
  const kf = q(".ag.dk > .kf", fastg);
  if (kf && !ui.reduce) await ui.move(kf, { height: 0, opacity: 0 }, "morph", "--dur-fast");
  Object.assign(decisionKey, { st: "ok", ms: r.ms ?? null });
  dk.open = false;
  renderFast(); ui.sfx("done");
  const row = q(".ag.dk", fastg); if (row) ui.bulge(row, 1.01);
  live.textContent = t("pt.ok");
  q('.st-choice[data-way="or"]', fastg)?.focus({ preventScroll: true });   // 行にボタンが無くなるので、選んだやり方へ戻す
}
async function openEdit() {
  if (!S.entry || S.open) return;
  const e = S.entry, info = isCustomConn(e.c) ? S.custom[e.c] || {} : {};
  S.panel = panelOf(e.a, "edit", { c: e.c || "fw", m: e.m || "", name: info.name || "", url: info.url || "" });
  await ui.hide(listEl);
  S.open = true;
  renderPanel(); renderFast(); renderFoot();
  ui.show(addp); ui.sfx("tick");
  focusFirst();
}
async function closeEdit() {
  closeMenu(true); ++S.run;
  await ui.hide(addp);
  S.open = false; S.panel = panelOf(S.panel.a);
  renderAgents();
  ui.show(listEl); ui.sfx("tick");
  q('[data-act="edit"]', listEl)?.focus({ preventScroll: true });
}

// ---------- ログイン（Pleiad の［ログイン］［ログインし直す］［インストール］［状態を確認］） ----------
const CLI_AGENTS = AGENT_IDS.filter((a) => a !== PA);
function mergeCli(info) {
  if (!info) return;
  S.cli = { ...(S.cli || {}), ...info };
  afterCli();
}
function loadCliStatuses() {
  if (SHOT) return;
  for (const a of CLI_AGENTS) {
    const kind = AGENT_KIND[a];
    api.invoke("agent:cli", { kind }).then(mergeCli).catch(() => mergeCli({ [kind]: null }));
  }
}
async function refreshCli(a) {
  if (SHOT) return;
  const kind = a ? AGENT_KIND[a] : undefined;
  const info = await api.invoke("agent:cli", { refresh: true, ...(kind ? { kind } : {}) }).catch(() => null);
  if (info) mergeCli(info);
}
async function cliAct(act, a, b) {
  if (act === "install") {
    const url = cliOf(a)?.installUrl;
    if (b) ui.bulge(b);
    ui.sfx("tick");
    if (url && !SHOT) window.open(url, "_blank", "noopener");
    return;
  }
  if (act === "cancel") { if (!SHOT) cancelLogin(a); delete S.pending[a]; afterCli(); ui.sfx("off"); return; }
  if (act === "check") {
    S.pending[a] = "check"; afterCli();
    await refreshCli(a);
    delete S.pending[a]; afterCli(cliSt(a) === "on");
    return;
  }
  S.pending[a] = "login"; ui.sfx("tick"); afterCli();
  live.textContent = t("pt.st.pending");
  if (SHOT) return;   // 画面写し：待っている形で止める
  const r = await startLogin(a);
  if (S.pending[a] !== "login") return;   // やめた
  delete S.pending[a];
  await refreshCli(a);
  const on = cliSt(a) === "on";
  afterCli(on);
  if (!on && r.error !== "cancelled") { ui.sfx("off"); live.textContent = f("ob.err.login", { agent: AGENT_NAME[a] }); }
}
/** CLI の状態が変わったら描き直す。done はログインが済んだ（状態の印をふくらませる） */
function afterCli(done) {
  if (S.phase !== "flow" || S.step !== "agent" || S.panel.busy) return;
  // まだ何も触っていなければ、届いた状態で初めの選択を決め直す（Claude Code が無い PC は Pleiad Agent）
  if (S.open && S.panel.mode === "add" && !S.panel.touched && !S.entry) S.panel = panelOf(defaultAgent());
  renderAgents();
  if (!done) return;
  const st = q('.kf .st-stl .st-stat[data-s="ok"]', obp);
  if (st) ui.bulge(st, 1.12);
  ui.sfx("done"); live.textContent = t("pt.st.on");
}

// ---------- 一覧（設定の選ぶ欄と同じ動き。モデルの欄だけ、頭に検索の欄） ----------
const menu = document.createElement("div");
menu.className = "st-menu"; menu.id = "obMenu"; menu.setAttribute("role", "listbox"); menu.hidden = true;
document.body.append(menu);
let M = null;
// 画面写しの見本（設定の見本と同じ値）
const DEMO_MODELS = {
  cc: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
  cx: ["gpt-5.5-codex", "gpt-5.5", "gpt-5.5-mini"],
  cp: ["claude-sonnet-5.5", "gpt-6.2-sol", "claude-haiku-4.5"],
  "pa|fw": ["accounts/fireworks/models/glm-5p3", "accounts/fireworks/models/kimi-k3", "accounts/fireworks/models/qwen3p8-max"],
  "pa|or": ["anthropic/claude-sonnet-5-5", "openai/gpt-5.5", "moonshotai/kimi-k3", "z-ai/glm-5p3"],
  "pa|oa": ["gpt-5.5", "gpt-5.5-mini"],
  "pa|an": ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
};
const modelKeyOf = (e) => (viaConn(e) ? `${e.a}|${e.c}` : e.a);
/** モデルの一覧（読んでいなければ読みに行き、届いたら開いている一覧を描き直す）。"loading"・配列・null（一覧が無い） */
function modelList(e) {
  if (SHOT) return DEMO_MODELS[modelKeyOf(e)] ?? (viaConn(e) ? DEMO_MODELS[`pa|${e.c}`] : null) ?? null;
  if (isNewCustom(S.panel)) return null;
  const value = S.panel.key.trim() || undefined, got = cachedModels(e);
  if (got !== undefined && !value) return got;
  const k = modelKeyOf(e);
  loadModels(e, S.custom, value).then(() => { if (M && M.d.model === k) { M.d = selDef("model"); fillMenu(); place(); } });
  return got === undefined ? "loading" : got;
}
function selDef(kind) {
  const p = S.panel;
  if (kind === "conn") {
    const opts = [...(AGENT_CONNS[p.a] || []), ...Object.keys(S.custom)].map((c) => ({ v: c, label: connName(c), icon: connIcon(c), sub: connSub(c) }))
      .concat({ v: CUSTOM, label: t("pt.conn.custom"), icon: "custom", sub: t(AGENT_API[p.a] || "pt.cu.openai") });
    // CLI は先頭に「ログイン（既定）」（2 行目は今のログインの状態）
    if (p.a !== PA) opts.unshift({ v: "", label: t("pt.conn.login"), icon: AGENT_ICON[p.a], sub: cliWord(cliSt(p.a)) });
    return { cur: p.c || "", opts, pick: (v) => {
      const info = S.custom[v] || {};
      Object.assign(p, { c: v, m: "", key: "", name: info.name || "", url: info.url || "", err: null, touched: true });
      renderPanel();
    } };
  }
  const e = { ...panelEntry(p), m: "" }, list = modelList(e);
  const items = Array.isArray(list) ? list.map((m) => ({ v: m, label: modelText({ ...e, m }) || m, mono: true })) : [];
  return { cur: p.m || "", search: true, model: modelKeyOf(e), list, opts: [{ v: "", label: t("pt.model.def") }, ...items], pick: (v) => {
    p.m = v; p.touched = true; renderPanel();
  } };
}
function optHTML(o, i, curV) {
  const sel = !o.typed && o.v === curV;
  if (o.icon) return `<div class="st-opt has-mk" role="option" id="obOpt${i}" data-i="${i}" aria-selected="${sel}"><span class="opt-mk">${brandIcon(o.icon)}</span><span class="tx"><span>${esc(o.label)}</span>${o.sub ? `<span class="sub">${esc(o.sub)}</span>` : ""}</span><span class="opt-ck">${ui.icon("check", "sm")}</span></div>`;
  return `<div class="st-opt" role="option" id="obOpt${i}" data-i="${i}" aria-selected="${sel}">${ui.icon("check", "sm")}<span class="tx"><span${o.mono ? ' class="mono"' : ""}>${esc(o.label)}</span></span></div>`;
}
// モデルの一覧：検索の語で絞る。一覧のどれにも当たらなければ、打った ID をそのまま 1 行にする（Enter で使う。設定・Pleiad と同じ）
function visibleOpts() {
  if (!M.d.search) return M.d.opts;
  const raw = (M.q || "").trim(), qq = raw.toLowerCase();
  let opts = qq ? M.d.opts.filter((o) => o.v && (o.v.toLowerCase().includes(qq) || o.label.toLowerCase().includes(qq))) : M.d.opts;
  if (raw && !opts.length) opts = [{ v: raw, label: raw, mono: true, typed: true }];
  return opts;
}
function fillMenu() {
  const opts = M.vis = visibleOpts();
  const items = opts.map((o, i) => optHTML(o, i, M.d.cur)).join("");
  if (M.d.search) {
    if (!q(".st-msearch", menu)) {
      menu.innerHTML = `<div class="st-msearch"><input class="ui-field" type="text" data-q placeholder="${esc(t("pt.m.search"))}" aria-label="${esc(t("pt.m.search"))}" autocomplete="off" spellcheck="false"></div><div class="st-mopts" role="presentation"></div>`;
      const inp = q("[data-q]", menu);
      inp.value = M.q || "";
      inp.addEventListener("input", () => { M.q = inp.value; M.hl = 0; fillMenu(); place(); });
      inp.addEventListener("keydown", (e) => menuKey(e, M.b));
    }
    const note = M.d.list === "loading" ? `<p class="st-mnote">${stat("busy", t("pt.testing"))}</p>` : M.d.list ? "" : `<p class="st-mnote">${esc(t("pt.m.noList"))}</p>`;
    q(".st-mopts", menu).innerHTML = items + note;
  } else menu.innerHTML = items;
  ui.mount(menu);
  qa('[data-s="busy"] .ico', menu).forEach(spin);
  hlOpt(Math.min(M.hl, Math.max(0, opts.length - 1)));
}
// 一覧の置き場所：下に収まらず上に収まるなら上（窓の大きさは変えない）
function place(first = false) {
  if (!M) return;
  const r = M.b.getBoundingClientRect(), gap = ui.num("--sp-1"), pad = ui.num("--sp-2");
  const w = menu.offsetWidth, h = menu.offsetHeight;
  if (first) M.up = r.bottom + gap + h > innerHeight - pad && r.top - gap - h > pad;
  menu.classList.toggle("is-up", M.up);
  menu.style.left = Math.max(pad, Math.min(innerWidth - w - pad, r.right - w)) + "px"; // design-ignore: 一覧の置き場所（計算した座標）
  menu.style.top = (M.up ? r.top - gap - h : r.bottom + gap) + "px"; // design-ignore: 一覧の置き場所（計算した座標）
}
function toggleMenu(b) { if (M && M.b === b) closeMenu(); else openMenu(b); }
function openMenu(b) {
  closeMenu(true);
  const d = selDef(b.dataset.sel);
  M = { b, d, q: "", hl: Math.max(0, d.opts.findIndex((o) => o.v === d.cur)), up: false };
  menu.innerHTML = "";
  menu.hidden = false;
  fillMenu();
  place(true);
  const gap = ui.num("--sp-1");
  b.setAttribute("aria-expanded", "true");
  ui.fade(b, { "--o": 1 }, "--dur-fast");
  if (ui.reduce) ui.animate(menu, { opacity: [0, 1] }, { duration: ui.sec("--dur-fast") });
  else { ui.animate(menu, { opacity: 0, scale: .96, y: M.up ? gap : -gap }, { duration: 0 }); ui.move(menu, { opacity: 1, scale: 1, y: 0 }, "pop", "--dur-fast"); }
  ui.sfx("tick");
  if (d.search && !SHOT) q("[data-q]", menu)?.focus({ preventScroll: true });   // 写しでは焦点の輪を出さない（設定と同じ）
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
  q(`.st-opt[data-i="${i}"]`, menu)?.scrollIntoView({ block: "nearest" });
  M.b.setAttribute("aria-activedescendant", "obOpt" + i);
}
function choose(i) {
  if (!M) return;
  const o = (M.vis || M.d.opts)[i]; if (!o) return;
  const d = M.d, kind = M.b.dataset.sel;
  closeMenu();
  if (o.v !== d.cur) { d.pick(o.v); ui.sfx("tick"); }
  q(`[data-sel="${kind}"]`, obp)?.focus({ preventScroll: true });
}
function menuKey(e, b) {
  const open = M && M.b === b;
  const list = open ? (M.vis || M.d.opts) : [], n = list.length;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (!open) openMenu(b); else if (n) hlOpt((M.hl + (e.key === "ArrowDown" ? 1 : -1) + n) % n); }
  else if (e.key === "Enter" && open) { e.preventDefault(); if (n) choose(M.hl); }
  else if (e.key === " " && open && !e.target.matches("input")) { e.preventDefault(); if (n) choose(M.hl); }
  else if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); closeMenu(); b.focus({ preventScroll: true }); }
  else if (e.key === "Tab" && open) closeMenu();
}
menu.addEventListener("pointermove", (e) => { const o = e.target.closest(".st-opt"); if (o && M) hlOpt(+o.dataset.i); });
menu.addEventListener("click", (e) => { const o = e.target.closest(".st-opt"); if (o) choose(+o.dataset.i); });
document.addEventListener("pointerdown", (e) => { if (M && !menu.contains(e.target) && !M.b.contains(e.target)) closeMenu(); }, true);
document.addEventListener("scroll", (e) => { if (M && !menu.contains(e.target)) closeMenu(true); }, true);

// ---------- つなぐ（確かめてから。ログインのエージェントも、つなぐ前にモデルの応答を確かめる） ----------
const issueOf = (r) => (r.error === "billing" ? String(r.message || "").split(".").pop() : null);
/** 確かめる。返り値は { ok, ms, error, stage, issue, c }（c はカスタムを新しく作ったときの鍵の名前） */
async function verifyPanel(onStage) {
  const p = S.panel, value = p.key.trim();
  if (SHOT) { onStage(0); await wait("--dur-ob-check"); onStage(1); await wait("--dur-ob-check"); return { ok: true, ms: 470, c: p.c === CUSTOM ? "CUSTOM_DEMO_API_KEY" : p.c }; }
  if (!viaConn(p)) { onStage(0); const r = await testAgent(profileOf(panelEntry(p))); return { ...r, stage: 0 }; }
  if (isCustomConn(p.c)) {
    const c = p.c === CUSTOM ? newCustomRef() : p.c;
    const info = { name: p.name.trim() || hostOf(p.url.trim()) || t("pt.conn.custom"), url: p.url.trim() };
    onStage(0);
    const r = await testAgent(profileOf({ a: p.a, c, m: p.m }, { ...S.custom, [c]: info }), value || undefined);
    const issue = issueOf(r);
    if ((r.ok || issue) && value) { try { await api.invoke("secrets:set", { name: c, value }); } catch { return { ok: false, error: "save", stage: 0 }; } }
    if (r.ok || issue) S.custom[c] = info;
    return { ...r, issue, c, stage: 0 };
  }
  // キーを新しく入れたときは「キー → モデルの応答」の 2 段。保存済みのキーは 1 段（モデルの応答）に見せる
  if (p.a !== PA) {
    onStage(0);
    const r = await verifyCli(panelEntry(p), S.custom, value);
    return { ...r, issue: issueOf(r), c: p.c, stage: 0 };
  }
  const r = value ? await verifyKey(p.c, value, p.m, onStage) : await verifySaved(p.c, p.m, () => onStage(0));
  const issue = r.issue || null;
  return { ...r, issue, c: p.c, stage: value ? r.stage : 0 };
}
async function goPanel() {
  const p = S.panel;
  if (!S.open || !canGo()) return;
  closeMenu(true);
  const editing = p.mode === "edit";
  let c = p.c, ms = null, issue = null;
  if (!sameAsEntry(p)) {
    const id = ++S.run, alive = () => id === S.run;
    p.chkL = checkList(p);
    const n = p.chkL.length;
    p.busy = true; p.err = null; p.chk = Array(n).fill("wait");
    qa(".st-choice, .st-sel, [data-f], .paste", obp).forEach((x) => setDis(x, true));
    qa("input", obp).forEach((x) => { x.readOnly = true; });
    syncPanel(); live.textContent = t("pt.testing");
    if (!S.woke) ch.setState("thinking");
    const onStage = (i) => { const k = Math.min(i, n - 1); for (let j = 0; j < k; j++) p.chk[j] = "ok"; p.chk[k] = "run"; syncPanel(); };
    let r;
    try { r = await verifyPanel(onStage); } catch { r = { ok: false, error: "net", stage: 0 }; }
    if (!alive()) return;
    p.busy = false; p.key = "";   // 値を画面に残さない
    if (!r.ok && !r.issue) {
      p.err = r.error || "net";
      const k = Math.min(r.stage ?? 0, n - 1);
      p.chk = p.chk.map((_, j) => (j < k ? "ok" : j === k ? "bad" : "wait"));
      renderPanel();
      if (!S.woke) ch.setState("off");
      ui.sfx("off");
      const box = q(".keyf", obp) || q(".err", obp), a2 = ui.num("--sz-shake");
      if (box && !ui.reduce) ui.animate(box, { x: [0, -a2, a2, -a2 * .6, a2 * .6, 0] }, { duration: ui.sec("--dur-slow") });
      live.textContent = errText(p);
      return;
    }
    p.chk = p.chk.map(() => "ok"); syncPanel(); ui.sfx("tick");
    c = r.c ?? c; ms = r.ms ?? null; issue = r.issue || null;
    if (viaConn(p)) Object.assign(keyOf(c), issue ? { st: "stopped", issue, ms } : { st: "ok", issue: null, ms });
    if (viaConn(p) && c === DK && !SHOT) {
      decisionKey.st = "ok";
      if (fast.on && fast.way === "or") checkDecisionKey();
    }
    await wait("--dur-ob-check", .5); if (!alive()) return;
  }
  S.entry = { ...(viaConn(p) ? { a: p.a, c, m: p.m } : { a: p.a, m: p.m }), st: issue ? "stopped" : "ok", ...(issue ? { issue } : {}) };
  saveAgents(); saveProgress();
  await ui.hide(addp);
  S.open = false; S.panel = panelOf(p.a);
  renderAgents();
  ui.show(listEl);
  const row = q(".ag", listEl);
  if (issue) {
    if (!S.woke) ch.setState("off");
    ui.sfx("off");
    live.textContent = f("ob.stop.any", { prov: connName(c) });
    return;
  }
  if (row && !editing) ui.bulge(row, 1.01);
  live.textContent = f("ob.connected", { name: entryName(S.entry, S.custom) });
  if (!S.woke) {
    S.woke = true; ch.setState("on"); ui.sfx("on"); ui.bulge(charEl, 1.06);
    await say(S.again ? t("ob.say.back") : f("ob.say.wake", { name: S.name }));
  } else { ch.setState("on"); ui.sfx("done"); }
}

/** つないだ組を設定に書く。並び（routing.list）はその 1 つ（2 回目は先頭に置き、ほかは残す）。はじめては仕事ごとには分けない */
async function saveAgents() {
  if (SHOT || !S.settings || !S.entry) return;
  const prof = profileOf(S.entry, S.custom);
  // はじめては選んだ 1 つだけを持つ（既定の候補や、つなぎ直す前の候補を残さない）。2 回目は今の候補を残し、先頭に置く
  const agents = S.again ? (S.settings.agents || []).filter((x) => x.id !== prof.id).concat(prof) : [prof];
  const was = S.settings.routing || {};
  const list = S.again ? [prof.id, ...(was.list || []).filter((x) => x !== prof.id)] : [prof.id];
  // 2 回目は、仕事ごとに分ける設定（split・tiers・pc）を残す
  const routing = S.again ? { ...was, list } : { ...was, split: false, list };
  try { S.settings = await api.invoke("settings:set", { agents, routing }); } catch { /* 保存できなくても手順は進める */ }
}

/** 途中のページを設定に覚える（起動し直しても続きから。画面写し・2 回目は書かない） */
function saveProgress() {
  if (SHOT || S.again || !S.settings) return;
  const onboarding = progressFromState({ ...S, agent: S.entry ? idOf(S.entry) : undefined, stopped: S.entry?.issue });
  S.settings = { ...S.settings, onboarding };
  api.invoke("settings:set", { onboarding }).catch(() => {});
}

// ---------- 名前・声・見た目 ----------
const stopKbd = () => t(S.os === "mac" ? "pt.stop.kbd.mac" : "pt.stop.kbd");
const nameIn = $("name"), play = $("play");
const voiceSeg = ui.segmented($("voiceseg"), (v) => { S.voice = v; saveProgress(); preview(); });
// 見た目の色の丸は設定と同じ部品（大きい丸）
$("looks").innerHTML = looks(S.look, { lg: true, label: t("pt.look") });
ui.mount($("looks"));
const lookSel = wireLooks($("looks").firstElementChild, (v) => { S.look = v; renderChar(); saveProgress(); ui.bulge(charEl, 1.05); ui.sfx("tick"); });
function renderChar() {
  if (nameIn.value !== S.name) nameIn.value = S.name;
  const shown = S.name.trim() || "Albireo";
  plate.textContent = shown;
  orb.setAttribute("aria-label", f("ob.orb", { name: shown }));
  const kbd = stopKbd();
  $("stop-l").textContent = f("ob.t.stop", { kbd });
  $("stop-kbd").textContent = kbd;
  $("stop-sub").textContent = f("ob.t.stop.sub", { name: shown });
  $("name-msg").hidden = !!S.name.trim();
  nameIn.toggleAttribute("data-bad", !S.name.trim());
  lookSel.set(S.look);
  if (ob.dataset.look !== S.look) { ob.dataset.look = S.look; ch.refreshTheme(); cho.refreshTheme(); }
  play.setAttribute("aria-pressed", String(S.preview));
  play.querySelector(".pl").dataset.i18n = S.preview ? "pt.voice.stop" : "pt.voice.play"; A.i18n.apply(play);
  const pi = play.querySelector(".pi"), want = S.preview ? "stop" : "play";
  if (pi.dataset.icon !== want) { pi.dataset.icon = want; ui.mount(play); }
  renderFoot();
}
let pv = 0;
async function preview() {
  const id = ++pv;
  S.preview = true; renderChar(); ch.setState("speaking");
  await say(f("ob.voice.line", { name: S.name.trim() || "Albireo" }), { voice: S.voice });
  if (id !== pv) return;
  S.preview = false; renderChar(); if (S.phase === "flow") ch.setState("on");
}
play.addEventListener("click", () => { if (S.preview) { stopSpeech(); S.preview = false; renderChar(); ch.setState("on"); } else preview(); });
nameIn.addEventListener("input", () => { S.name = nameIn.value; renderChar(); });
nameIn.addEventListener("change", () => saveProgress());

// ---------- 操作の権限・ダウンロード・Mac の許可 ----------
function renderTrust() {
  const mac = S.os === "mac";
  $("mac").hidden = !mac;
  q('[data-i18n="ob.t.key"]', $("p-trust")).textContent = t(platformKey("ob.t.key", mac));
  ["stt", "op"].forEach((k) => {
    const x = S.dl[k], row = document.querySelector(`.dl[data-k="${k}"]`);
    row.hidden = !x.items.length;
    row.querySelector(".lb").textContent = t(k === "op" ? platformKey("ob.dl.op", mac) : "ob.dl.stt");
    const size = f("ob.dl.total", { b: gb(rowBytes(x)).toFixed(k === "op" ? 2 : 1) });
    const label = x.items[0]?.label;
    row.querySelector(".sub").textContent = (label && k === "stt" ? `${label} · ` : "") + size + (k === "stt" && S.gpu === "none" ? ` · ${t("ob.dl.nogpu")}` : "");
  });
  // 「この PC で動かす」を選んでいれば 3 行目に出す（大きさ · 動く場所。進み具合は同じ .dl）
  const fr = q('.fast-dl[data-at="trust"]'), op = q('.dl[data-k="op"]');
  if (fastDlOn()) {
    const html = fastDlHTML("trust");
    if (fr) fr.outerHTML = html; else op.insertAdjacentHTML("afterend", html);
    const nr = q('.fast-dl[data-at="trust"]'); ui.mount(nr); paintFastDl(nr);
  } else fr?.remove();
  $("p-trust").querySelector(".dl")?.closest(".blk")?.toggleAttribute("hidden", !S.dl.stt.items.length && !S.dl.op.items.length && !fastDlOn());
  renderDl(true);
  renderVe();
  ["acc", "scr", "mic"].forEach((k) => {
    const row = document.querySelector(`.pm[data-k="${k}"]`), rt = row.querySelector(".rt"), s = S.mac[k];
    if (row.dataset.s === s && rt.childElementCount) return;
    row.dataset.s = s;
    rt.innerHTML = s === "ok" ? `<span class="ok">${ui.icon("check", "sm")}</span><span>${t("ob.mac.ok")}</span>`
      : s === "wait" ? `<span class="run">${ui.icon("spin", "sm")}</span><span>${t("ob.mac.wait")}</span>`
      : `<button class="ui-btn tb" type="button" data-size="sm"><span>${t("ob.mac.allow")}</span></button>`;
    ui.mount(rt);
    if (s === "wait") spinIn(rt);
    rt.querySelector("button")?.addEventListener("click", () => askMac(k, row));
  });
}
// 自分の声を覚える（任意）。行の右に［はじめる］、押すと行の下に読む文の欄が開く。覚えたら「覚えました」
// 覚えたら欄は閉じ、行の「覚えました」だけを残す（同じことを 2 か所で言わない）
const enroll = createEnroll({ shot: SHOT, isMac: () => S.os === "mac", onUpdate: () => renderVe(), onEnd: (ok) => { if (ok) { S.voiceOk = true; void enroll.close(); A.ui.bulge($("ve-rt"), 1.08); } renderVe(); } });
enroll.mount($("ve"));
function renderVe() {
  const row = q(".ve-row"), rt = $("ve-rt"), busy = enroll.active();
  const s = busy ? "run" : S.voiceOk ? "ok" : "no";
  const sig = s + A.i18n.lang;
  if (rt.dataset.sig === sig) return;
  rt.dataset.sig = sig; row.dataset.s = s;
  rt.innerHTML = s === "run" ? "" : s === "ok"
    ? `<span class="ok">${ui.icon("check", "sm")}</span><span>${t("ob.ve.ok")}</span><button class="ui-btn tb" type="button" data-size="sm"><span>${t("pt.ve.again")}</span></button>`
    : `<button class="ui-btn tb" type="button" data-size="sm"><span>${t("pt.ve.start")}</span></button>`;
  ui.mount(rt);
  rt.querySelector("button")?.addEventListener("click", () => { ui.sfx("tick"); stopSpeech(); void enroll.start(); });
}
async function askMac(k, row) {
  S.mac[k] = "wait"; renderTrust(); ui.sfx("tick");
  if (SHOT) return;
  api.invoke("settings:openMacPerm", { k }).catch(() => {});
  // 人がシステム設定で許可するのを待つ（画面収録はアプリの開き直しが要ることがある）
  for (let i = 0; i < 90 && S.mac[k] === "wait"; i++) {
    await wait("--dur-beat", 2);
    const got = await api.invoke("settings:macPerms").catch(() => null);
    if (got?.[k]) { S.mac[k] = "ok"; renderTrust(); ui.sfx("done"); ui.bulge(row, 1.01); return; }
  }
  // 待ち続けても許可されなかったら、回り続ける印のままにせず、もう一度［許可する］を押せる形へ戻す
  if (S.mac[k] === "wait") { S.mac[k] = "no"; renderTrust(); }
}
function spinIn(el) { const s = el.querySelector(".run .ico"); if (s && !ui.reduce) ui.animate(s, { rotate: 360 }, { duration: ui.sec("--dur-orbit") / 3, repeat: Infinity, ease: "linear" }); }
function renderDl(force = false) {
  ["stt", "op"].forEach((k) => {
    const row = document.querySelector(`.dl[data-k="${k}"]`), x = S.dl[k], rt = row.querySelector(".rt");
    if (!x.items.length) return;
    const p = rowP(x), b = gb(rowBytes(x));
    row.querySelector(".bar i").style.setProperty("--dl", String(p));
    const sig = x.s + (x.s === "run" || x.s === "wait" ? Math.floor(p * 100) : "") + A.i18n.lang;
    if (!force && rt.dataset.sig === sig) return;
    const changed = row.dataset.s !== x.s;
    rt.dataset.sig = sig; row.dataset.s = x.s;
    if (x.s === "run" || x.s === "wait") {
      rt.innerHTML = `<span>${f("ob.dl.size", { a: (p * b).toFixed(k === "op" ? 2 : 1), b: b.toFixed(k === "op" ? 2 : 1) })}</span>`;
    } else if (x.s === "ok") {
      rt.innerHTML = `<span class="ok">${ui.icon("check", "sm")}</span><span>${t("ob.dl.ok")}</span>`;
      if (changed && !force) ui.bulge(rt, 1.08);
    } else if (x.s === "fail") {
      rt.innerHTML = `<span>${ui.icon("alert", "sm")}</span><span>${t("ob.dl.fail")}</span><button class="ui-btn tb" type="button" data-size="sm"><span>${t("ob.dl.retry")}</span></button>`;
      ui.mount(rt);
      rt.querySelector("button").addEventListener("click", () => { ui.sfx("tick"); startDl(k); });
    }
  });
  renderRing();
}

// ---------- 手順の行き来 ----------
async function go(to, { instant = false, speak = true, save = true } = {}) {
  if (to === S.step && !instant) return;
  const dir = ORDER.indexOf(to) >= ORDER.indexOf(S.step) ? 1 : -1;
  const from = panes[S.step];
  if (S.step === "trust" && to !== "trust") void enroll.close();
  S.step = to; S.seen.add(to);
  if (save) saveProgress();
  stopSpeech(); S.preview = false;
  if (!instant && !from.hidden && from !== panes[to]) {
    const dx = ui.num("--sp-6");
    await ui.move(from, { x: -dx * dir, opacity: 0 }, "slide", "--dur-fast");
    from.hidden = true; ui.animate(from, { x: 0, opacity: 1 }, { duration: 0 });
    const el = panes[to]; el.hidden = false; body.scrollTop = 0;
    ui.animate(el, ui.reduce ? { opacity: 0 } : { x: dx * dir, opacity: 0 }, { duration: 0 });
    ui.move(el, { x: 0, opacity: 1 }, "slide", "--dur-base");
  } else {
    Object.entries(panes).forEach(([k, el]) => { el.hidden = k !== to; });
  }
  renderSteps(instant); renderFoot();
  if (to === "char") { renderChar(); requestAnimationFrame(() => voiceSeg.pick(S.voice, true)); }
  if (to === "trust") renderTrust();
  if (instant || !speak) return;
  if (to === "char") say(t("ob.say.char"));
  if (to === "trust") say(f("ob.say.trust", { kbd: stopKbd() }));
}
steps.addEventListener("click", (e) => { const b = e.target.closest(".st"); if (b && b.getAttribute("aria-disabled") !== "true") { ui.sfx("tick"); go(b.dataset.step); } });
back.addEventListener("click", () => { const i = ORDER.indexOf(S.step); if (i > 0) { ui.sfx("tick"); go(ORDER[i - 1]); } });
next.addEventListener("click", () => {
  if (next.getAttribute("aria-disabled") === "true") {
    if (S.step === "char") { ui.bulge($("name-msg"), 1.04); nameIn.focus(); }
    if (S.step === "agent" && !S.panel.busy) {
      // 欄が開いていれば［つなぐ］に、止まった組の行なら［編集］に目を向ける
      const b = S.open ? q('[data-act="go"]', obp) : q('[data-act="edit"]', listEl);
      if (b) { ui.bulge(b, 1.06); if (b.getAttribute("aria-disabled") === "true") nudge(); else b.focus({ preventScroll: true }); }
    }
    return;
  }
  if (S.again) return finish();
  const i = ORDER.indexOf(S.step); ui.sfx("tick"); go(ORDER[i + 1]);
});
agree.addEventListener("click", () => finish());

// ---------- あいさつ（光の点 → キャラが現れる） ----------
async function intro() {
  const id = ++S.run, alive = () => id === S.run;
  const items = [plate, $("go")];
  ui.animate(charEl, { opacity: 0, scale: .06 }, { duration: 0 });
  ui.animate(items, { opacity: 0 }, { duration: 0 });
  ui.animate(spark, { opacity: 0, scale: 0 }, { duration: 0 });
  await wait("--dur-beat", .4); if (!alive()) return;
  ui.move(spark, { opacity: 1, scale: 1 }, "pop", "--dur-base");
  await wait("--dur-beat", .9); if (!alive()) return;
  ui.sfx("emerge");
  ui.fade(spark, { opacity: 0 }, "--dur-base");
  await ui.move(charEl, { opacity: 1, scale: 1 }, "emerge", "--dur-base"); if (!alive()) return;
  ui.animate(items, ui.reduce ? { opacity: [0, 1] } : { opacity: [0, 1], y: [ui.num("--sz-rise"), 0] }, { ...ui.spring("pop"), delay: ui.stagger(ui.sec("--dur-stagger") * 4) });
}
async function start() {
  ++S.run; ui.sfx("tick");
  S.phase = "flow"; renderPhase();
  flow.hidden = false;
  ui.animate(flow, ui.reduce ? { opacity: 0 } : { opacity: 0, x: ui.num("--sp-6") }, { duration: 0 });
  ui.move(flow, { opacity: 1, x: 0 }, "slide", "--dur-base");
  // あいさつの間に CLI の状態が届いていれば、初めの選択を決め直す（Claude Code が無い PC は Pleiad Agent）
  if (S.open && S.panel.mode === "add" && !S.panel.touched && !S.entry) S.panel = panelOf(defaultAgent());
  renderAgents();
  await go("agent", { instant: true });
  startDl();   // O-19：「はじめる」の後に裏で始める
  requestAnimationFrame(focusFirst);
}
$("go").addEventListener("click", start);

// ---------- 終わり：キャラが右下の星に収まり、窓が閉じる ----------
async function finish(instant = false) {
  const id = ++S.run, alive = () => id === S.run;
  stopSpeech(); S.preview = false;
  const line = S.again ? t("ob.say.ready") : t("ob.say.done");
  void enroll.close();
  S.phase = "done"; ob.dataset.phase = "done";
  if (!S.dlOn) startDl();
  if (!SHOT && !instant) {
    const cur = S.settings?.character || {};
    try { S.settings = await api.invoke("settings:set", { character: { ...cur, name: S.name.trim() || "Albireo", voice: S.voice, look: S.look } }); } catch { /* 名前は後で設定から直せる */ }
  }
  if (instant) {
    ui.animate([flow, side], { opacity: 0 }, { duration: 0 });
    ui.animate(deskbg, { opacity: 1 }, { duration: 0 });
    res.hidden = false; orb.style.opacity = ""; bubble.hidden = false;
    ui.animate([orb, bubble], { opacity: 1, scale: 1, x: 0, y: 0 }, { duration: 0 });
    sayNow(line, bcap);
    cho.setState("on");
    return;
  }
  ui.sfx("close");
  // 1. 手順の列と字幕が引く
  ui.move(flow, { opacity: 0, x: ui.num("--sp-6") }, "slide", "--dur-fast");
  ui.fade([plate, cap, $("wave")], { opacity: 0 }, "--dur-fast");
  ui.fade(deskbg, { opacity: 1 }, "--dur-slow");
  // 2. キャラが右下の星の場所へ飛び、星の中の大きさに縮む
  res.hidden = false; bubble.hidden = true;
  ui.animate(orb, { opacity: 0, scale: .6 }, { duration: 0 });
  const a = charEl.getBoundingClientRect(), b = orb.getBoundingClientRect();
  const k = (orb.offsetWidth * 2) / a.width;   // 星の中のキャラは星の 2 倍の大きさで描く（parts.css の .b-orb canvas）
  const dx = (b.left + b.width / 2) - (a.left + a.width / 2), dy = (b.top + b.height / 2) - (a.top + a.height / 2);
  ch.setState("on");
  await ui.move(charEl, { x: dx, y: dy, scale: k }, "glide"); if (!alive()) return;
  // 3. 星が現れて入れ替わる
  cho.setState("on");
  ui.animate(orb, { opacity: 1 }, { duration: 0 });
  ui.animate(charEl, { opacity: 0 }, { duration: 0 });
  ui.move(orb, { scale: 1 }, "pop");
  ui.fade(side, { opacity: 0 }, "--dur-fast");
  ui.sfx("done");
  await wait("--dur-beat", .4); if (!alive()) return;
  ui.show(bubble, { y: ui.num("--sz-rise") });
  await say(line, { el: bcap, who: cho });
  if (!alive() || SHOT) return;
  // 4. 窓を閉じて、本物の星（A の窓）に渡す。ダウンロードは本体で続く
  await wait("--dur-beat", .6);
  api.invoke("onboarding:finish").catch(() => {});
}
orb.addEventListener("click", () => { ui.sfx("tick"); });

// ---------- 2 回目（使えるエージェントが無くなった） ----------
function enterAgain() {
  S.again = true; S.woke = false; S.phase = "flow"; S.step = "agent";
  S.entry = null; S.open = true; S.panel = panelOf(defaultAgent());
  renderPhase(true); go("agent", { instant: true });
  renderChar(); renderAgents();
  ch.setState("off");
  requestAnimationFrame(focusFirst);
}

// ---------- 画面写しの状態（?state=。保存しない。値はモック agent-settings の例のデータ） ----------
// ?state=agent[-failed|-done|-edit|-stopped|-pending]・&ag=（選ぶエージェント）・&cn=（Pleiad Agent の接続先）・&fail=（失敗の種類）
// &missing=claude-code（Claude Code が無い PC）・&menu=conn|model（一覧を開いた形）・&q=（モデルの検索の語）
function fixture() {
  const you = "you@example.com", miss = P.get("missing");
  const mk = (kind, login, url) => (miss === kind ? { installed: false, installUrl: url } : { installed: login !== "none", ...(login === "none" ? {} : { login }), installUrl: url });
  S.cli = {
    "claude-code": mk("claude-code", { loggedIn: true, account: you }, "https://code.claude.com/docs/en/setup"),
    codex: mk("codex", { loggedIn: true, account: you }, "https://developers.openai.com/codex/cli/"),
    opencode: mk("opencode", { loggedIn: false }, "https://opencode.ai/docs/"),
    antigravity: mk("antigravity", { loggedIn: true, account: null }, "https://antigravity.google/docs/cli/install/"),
    devin: mk("devin", "none", "https://docs.devin.ai/cli"),
    copilot: mk("copilot", { loggedIn: true, account: null }, "https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli"),
    grok: mk("grok", { loggedIn: false }, "https://x.ai/cli"),
  };
  S.conns = { fw: { st: "ok", ms: 610 } };
}
function connectFirst() {
  S.entry = { a: "cc", m: "claude-opus-5-5", st: "ok" };
  S.open = false; S.woke = true; ch.setState("on");
}
function fastPreset(sub) {
  const part = Math.round(FAST_BYTES * .42);
  if (sub !== "fast") fast.on = true;
  if (["fastdl", "faststop", "fastspace", "fastok"].includes(sub)) fast.way = "local";
  if (["fastmem", "fastor", "fastorbad", "fastorok", "fastpa"].includes(sub)) fast.way = "or";
  if (sub === "fastcpu") Object.assign(fast, { accelerator: "cpu", mem: false });
  if (sub === "fastdl") Object.assign(fast.dl, { st: "run", got: part });
  if (sub === "faststop") Object.assign(fast.dl, { st: "stop", got: part });
  if (sub === "fastspace") Object.assign(fast.dl, { st: "space", got: 0, need: 1.2e9 });
  if (sub === "fastok") Object.assign(fast.dl, { st: "ok", got: FAST_BYTES });
  if (sub === "fastmem") fast.mem = false;
  if (["fastmem", "fastor", "fastorbad"].includes(sub)) { dk.open = true; dk.err = sub === "fastorbad" ? "key" : null; }
  if (sub === "fastorok") Object.assign(decisionKey, { st: "ok", ms: 380 });
  if (sub === "fastpa") { S.entry = { a: PA, c: DK, m: "", st: "ok" }; Object.assign(decisionKey, { st: "ok", ms: 380 }); }
}
function preset(v) {
  const [main, sub = "default"] = v.split("-");
  fixture();
  if (main === "again") { enterAgain(); sayNow(t("ob.say.again")); return; }
  S.phase = "flow"; renderPhase(true);
  if (main === "done") { connectFirst(); S.seen = new Set(ORDER); go("trust", { instant: true }); renderChar(); finish(true); return; }
  if (main === "agent") {
    const qa0 = P.get("ag"), a = AGENT_IDS.includes(qa0) ? qa0 : defaultAgent();
    const cn = P.get("cn");
    S.panel = panelOf(a, "add", [...CONNS, CUSTOM].includes(cn) ? { c: cn } : {});
    if (sub === "failed") {
      const err = P.get("fail") || (a === PA ? "key" : "login");
      const two = err !== "login" && a === PA && !isCustomConn(S.panel.c);
      Object.assign(S.panel, { err, chkL: two ? ["ob.chk.key", "ob.chk.model"] : ["ob.chk.model"], chk: two ? (err === "model" ? ["ok", "bad"] : ["bad", "wait"]) : ["bad"] });
    }
    if (sub === "pending") S.pending[a] = "login";
    if (sub === "done") { connectFirst(); if (cn && a !== PA) S.entry = { a, c: cn, m: "", st: "ok" }; sayNow(f("ob.say.wake", { name: S.name })); }
    if (sub === "edit") { connectFirst(); S.open = true; S.panel = panelOf("cc", "edit", { m: S.entry.m }); }
    if (sub === "stopped") { S.entry = { a: PA, c: "fw", m: "", st: "stopped", issue: P.get("fail") || "billing" }; S.open = false; }
    // レスポンスを速くする（任意）。fast（つないだ後・OFF）・faston（ON・まだ選んでいない）・fastdl（この PC・ダウンロード中）・
    // fastcpu（GPU が無い PC）・faststop（途中で止まった）・fastspace（空き容量が足りない）・fastok（準備できた）・fastmem（メモリが足りない）・
    // fastor（OpenRouter・キーの欄）・fastorbad（キーが違う）・fastorok（キーを入れた後）・fastpa（Pleiad Agent · OpenRouter でつないだ。同じキー）
    if (sub.startsWith("fast")) {
      connectFirst(); sayNow(f("ob.say.wake", { name: S.name }));
      fastPreset(sub);
    }
    go("agent", { instant: true }); renderChar(); renderAgents();
    if (sub.startsWith("fast")) requestAnimationFrame(() => fastBlk.scrollIntoView({ block: "end" }));
    const m = P.get("menu");
    if (m) requestAnimationFrame(() => { const b = q(`[data-sel="${m}"]`, obp); if (!b) return; openMenu(b); if (P.get("q")) { M.q = P.get("q"); q("[data-q]", menu).value = M.q; M.hl = 0; fillMenu(); place(); } });
    startDl(); return;
  }
  connectFirst(); S.seen = new Set(ORDER);
  if (main === "char") { go("char", { instant: true }); renderChar(); renderAgents(); requestAnimationFrame(() => voiceSeg.pick(S.voice, true)); sayNow(t("ob.say.char")); startDl(); return; }
  if (main === "trust") {
    if (P.get("os") === "mac") { S.os = "mac"; S.mac = { acc: "ok", scr: "no", mic: "no" }; }   // 写し用：1 つ許可済み・1 つ未許可
    if (sub.startsWith("fast")) fastPreset(sub);   // trust-fastdl など：ダウンロードの一覧の 3 行目
    go("trust", { instant: true }); renderChar(); renderAgents(); startDl(); renderTrust();
    sayNow(f("ob.say.trust", { kbd: stopKbd() }));
    // 声を覚える欄の写し：ve（読んでいる途中）・vedone（覚えた）。欄が見えるように下まで巻く
    if (sub === "ve") enroll.show("rec", 1);
    if (sub === "vedone") { S.voiceOk = true; renderVe(); }
    if (sub === "ve" || sub === "vedone") requestAnimationFrame(() => { body.scrollTop = body.scrollHeight; });
  }
}

// ---------- そのほか ----------
// Esc は読み上げを止めるだけ（この窓に焦点があるとき）。AI の作業を止めるのは Ctrl+Alt+Esc と星を押すこと（親の判断 12/17）
addEventListener("keydown", (e) => { if (e.key === "Escape") { stopSpeech(); if (S.preview) { S.preview = false; renderChar(); } } });
addEventListener("resize", () => { placeSide(true); renderSteps(true); });
addEventListener("albireo:lang", () => {
  renderAgents(); renderChar(); renderTrust(); renderSteps(true); enroll.mount($("ve"));
  if (S.phase === "done") sayNow(S.again ? t("ob.say.ready") : t("ob.say.done"), bcap);
});
// 言葉（あいさつの画面の右上。デモを英語で始められるように）。画面写しでは書かない
$("prefs").innerHTML = prefs();
wirePrefs($("prefs"), (p) => { if (!SHOT) api.invoke("settings:set", p).then((s) => { S.settings = s; }).catch(() => {}); });
api.on("settings:changed", (s) => { if (!SHOT) applyLanguage(s); });   // 設定の窓で変えた言葉もここに効かせる
// 字の形（Web フォント）が後から来ると手順の幅が変わる。印を置き直す
document.fonts?.ready.then(() => renderSteps(true));
new ResizeObserver(() => { if (!flow.hidden) renderSteps(true); }).observe(steps.querySelector("ol"));

function applyLook(s) {
  if (!s) return;
  applyLanguage(s);
  S.name = s.character?.name || "Albireo";
  S.voice = s.character?.voice || "soft";
  S.look = s.character?.look || "gold";
}

// 途中のページから続ける（設定に覚えた進み具合を戻す。つないだ組は settings.agents の id から読み戻す）
function resume(prog) {
  const p = prog.agent ? (S.settings?.agents || []).find((x) => x.id === prog.agent) : null;
  const e = entryOf(p);
  S.entry = e ? { a: e.a, ...(viaConn(e) ? { c: e.c } : {}), m: e.m, st: prog.stopped ? "stopped" : "ok", ...(prog.stopped ? { issue: prog.stopped } : {}) } : null;
  if (S.entry?.st === "stopped" && viaConn(S.entry)) Object.assign(keyOf(S.entry.c), { st: "stopped", issue: S.entry.issue });
  S.open = !S.entry;
  S.panel = panelOf(defaultAgent());
  S.seen = new Set(prog.seen);
  if (prog.name !== undefined) S.name = prog.name;
  if (prog.voice) S.voice = prog.voice;
  if (prog.look) S.look = prog.look;
  if (connected()) { S.woke = true; ch.setState("on"); }
  S.phase = "flow";
  renderPhase(true);
  flow.hidden = false;
  renderAgents();
  go(connected() ? prog.step : "agent", { instant: true, speak: false, save: false });
  renderChar();
  startDl();
}

async function boot() {
  const [settings, env, perms, st, secrets] = await Promise.all([
    api.invoke("settings:get").catch(() => null),
    api.invoke("settings:env").catch(() => ({ platform: api.platform, gpu: true })),
    api.invoke("settings:macPerms").catch(() => ({ acc: false, scr: false, mic: false })),
    api.invoke("onboarding:state").catch(() => ({ again: false })),
    SHOT ? null : api.invoke("secrets:list").catch(() => []),
    loadDownloads(),
    SHOT ? null : api.invoke("voice:profile", undefined).then((v) => { S.voiceOk = !!v?.registered; }, () => {}),
  ]);
  S.settings = settings;
  applyLook(settings);
  readCustom(settings);
  S.os = env.platform === "darwin" ? "mac" : "win";
  S.gpu = env.gpu ? "nvidia" : env.sttGpu ? "metal" : "none";
  S.mac = { acc: perms.acc ? "ok" : "no", scr: perms.scr ? "ok" : "no", mic: perms.mic ? "ok" : "no" };
  if (secrets) readSecrets(secrets);
  if (!SHOT) FAST_BYTES = await loadFast(fast, settings?.fast, changed => changed && !dk.open ? renderFast() : syncFastDl(), (issue) => {
    Object.assign(decisionKey, { st: !issue ? "ok" : issue === "key" ? "failed" : "stopped", issue });
    if (connected() && !dk.open) renderFast();
  }) || FAST_BYTES;
  // CLI の有無とログインは CLI を起こして確かめるので、最初の表示を待たせない（届いたら描き直す。読めなければ「確かめられませんでした」）
  if (!SHOT && fast.on && fast.way === "or") checkDecisionKey();
  loadCliStatuses();
  const want = P.get("state") || (st.again ? "again" : "hello");
  if (want === "hello") {
    // 前回の途中（あいさつを過ぎたページ）が残っていれば、そこから続ける
    const prog = sanitizeProgress(settings?.onboarding);
    if (prog) { resume(prog); return; }
    S.panel = panelOf(defaultAgent());
    renderAgents(); renderChar();
    renderPhase(true); intro();
    return;
  }
  S.panel = panelOf(defaultAgent());
  renderAgents(); renderChar();
  preset(want);
}
renderPhase(true);
boot();
