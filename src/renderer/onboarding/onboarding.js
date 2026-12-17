// Albireo のオンボーディング（初回の起動）。持ち主：単位 F。
// モックの最終版（mockups/agents-v2/ 12/17 11:47 承認）の動きを写し、中身を本物の IPC に替えた。
// 流れ：あいさつ → エージェント（エージェント → 接続先 → キー・ログイン・カスタム。確かめると、キャラが目を覚ます）
//       → 名前・声・見た目 → 操作の権限（同意）→ キャラが右下の星に収まり、窓が閉じて始まる。
// - つなぐと、足した順に振り分け（軽い・ふつう・重い・PC 操作）へ入る。PC 操作は画像を読めるものだけ。
// - キーは secrets:test で「キー → モデルの応答」の 2 段で確かめ、通ったら secrets:set で保存する（safeStorage）。
//   カスタム・ログインの接続先は agent:test で本体の接続試験を通す。値は画面に残さない（確かめた後は欄を空にする）。ログにも出さない。
// - ダウンロードは onboarding:downloads（C・D の口を F が束ねたもの）。「はじめる」の後に裏で始める。
// - ?state=again：2 回目の起動で使えるエージェントが無いとき（O-22）。ほかの ?state= は画面写し用（保存しない）。
// 秒・px は書かない（tokens.css と tokens.onboarding.css から読む。tools/lint-ui.py）。
// 接続先の表・アイコン・状態の行・色の丸・言葉（pt.*）は設定と共通（foundation/setup/parts.js）。
import { previewVoice } from "../voice/preview";
import { addIcons, PROV, AGENT_NAME, AGENT_IDS, AGENT_KIND, AGENT_ICON, AGENT_CONNS, CUSTOM, profileOf, pairOf, isLoginConn, isCustomConn, connOf, connName as connNameOf, hostOf, savedKey, prefs, wirePrefs, esc, mask, stl, stat, loginStl, looks, wireLooks, applyTheme, verifyKey, verifySaved, testAgent, brandOf, mark } from "../foundation/setup/parts.js";
import { defaultFireworks, fireworksDisplay } from "@shared/agent";
import { progressFromState, sanitizeProgress, nextDisabled, showKeyHint } from "./progress.js";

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
const route = $("route"), tiers = $("tiers"), addrow = $("addrow"), addp = $("addp");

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
const panelInit = () => ({ open: true, mode: "add", editKey: null, a: "cc", c: "an", err: null, busy: false, chk: [null, null], own: false, url: "", model: "", key: "", needKey: false });
const S = {
  phase: "hello", step: "agent", seen: new Set(["agent"]), again: false,
  name: "Albireo", voice: "soft", look: "gold",
  entries: [], panel: panelInit(), custom: {}, cli: {}, saved: {},
  dl: { stt: dlRow(), op: dlRow() }, dlOn: false,
  mac: { acc: "no", scr: "no", mic: "no" },
  os: "win", gpu: "nvidia",
  run: 0, speech: null, woke: false, preview: false,
  settings: null,
};
let claudeInstalled = true;
const fw = () => fireworksDisplay(defaultFireworks(S.settings?.agents ?? []), claudeInstalled, A.i18n.lang);

// ---------- 接続先・エージェントの見え方 ----------
const cliOf = (a) => S.cli[AGENT_KIND[a]] || null;
const installed = (a) => { const c = cliOf(a); return !c || c.installed !== false; };
const connName = (c) => connNameOf(c, S.custom);
const connModel = (c) => isLoginConn(c) ? t("pt.model.def") : c === "fw" ? fw().modelName : (PROV[c]?.model || S.custom[c]?.model || t("pt.model.def"));
const agName = (e) => e.c === "fw" ? fw().label : isLoginConn(e.c) ? AGENT_NAME[e.a] : `${AGENT_NAME[e.a]} · ${connName(e.c)}`;
const modelOf = (e) => connModel(e.c);
const entryKey = (e) => `${e.a}:${e.c}`;
const connected = () => S.entries.some((e) => e.st === "ok");
const newCustomRef = () => { let c; do { c = `CUSTOM_${rand4()}_API_KEY`; } while (S.custom[c] || S.entries.some((e) => e.c === c)); return c; };
const defaultConn = (a) => {
  const list = AGENT_CONNS[a].filter((c) => c !== CUSTOM);
  return list.find((c) => !S.entries.some((e) => e.a === a && e.c === c)) || CUSTOM;
};
const defaultAgent = () => AGENT_IDS.find((a) => AGENT_CONNS[a].some((c) => c !== CUSTOM && !S.entries.some((e) => e.a === a && e.c === c))) || AGENT_IDS[0];
function applyCli(info) {
  if (!info) return;
  S.cli = { ...S.cli, ...info };
}
function readCustomFromSettings(s) {
  S.custom = {};
  for (const a of s?.agents || []) {
    const p = pairOf(a);
    if (p && isCustomConn(p.c)) S.custom[p.c] = { secretRef: p.c, name: a.name || String(a.label || "").split(" · ").slice(1).join(" · ") || "カスタム", url: a.baseUrl || "", model: a.model || "", family: a.kind === "claude-code" ? "anthropic" : "openai", id: a.id, agent: p.a };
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
  const all = rowBytes(S.dl.stt) + rowBytes(S.dl.op);
  return all ? (rowGot(S.dl.stt) + rowGot(S.dl.op)) / all : 1;
}
function renderRing() {
  const busy = S.dlOn && ["stt", "op"].some((k) => S.dl[k].items.length && ["run", "fail"].includes(S.dl[k].s));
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

// ---------- エージェントの節（モック agents-v2 04） ----------
const AG_IDS = AGENT_IDS;
const sep = '<span class="sep" aria-hidden="true">·</span>';
const ERRKEY = { key: "ob.err.key", model: "ob.err.model", net: "ob.err.net", login: "ob.err.login", notInstalled: "ob.err.notInstalled", gone: "ob.err.gone" };
function errText(P) {
  const a = P.a, c = P.c;
  if (P.err === "model") return f("ob.err.model", { model: connModel(c) });
  if (P.err === "net") return f("ob.err.net", { prov: connName(c) });
  if (P.err === "login") return f("ob.err.login", { agent: AGENT_NAME[a] });
  if (P.err === "notInstalled") return f("ob.err.notInstalled", { agent: AGENT_NAME[a] });
  if (P.err === "gone") return t("ob.err.gone");
  return t(ERRKEY[P.err] || "ob.err.key");
}
function installBox(a) {
  const cli = cliOf(a);
  const cmd = cli?.installCommand || "";
  return `<div class="st-install" data-install="${esc(AGENT_KIND[a])}">
    <span>${esc(f("pt.install.title", { agent: AGENT_NAME[a] }))}</span>
    ${cmd ? `<span class="cmd"><code>${esc(cmd)}</code><button class="ui-btn st-tbtn" type="button" data-act="copy" data-cmd="${esc(cmd)}">${esc(t("pt.install.copy"))}</button></span>` : ""}
    ${cli?.installUrl ? `<span class="acts"><a class="st-link" href="${esc(cli.installUrl)}" target="_blank" rel="noopener" data-press data-press-scale="--press-chip">${esc(t("pt.install.how"))}${ui.icon("external", "sm")}</a></span>` : ""}
  </div>`;
}
function checksHtml(P, two) {
  if (!two && !P.chk.length) return "";
  const items = two ? [["0", "ob.chk.key"], ["1", "ob.chk.model"]] : [["0", "ob.chk.model"]];
  return `<ul class="checks"${P.busy || P.err ? "" : " hidden"}>${items.map(([i, k]) => `<li data-c="${i}" data-s="wait"><span class="ci"></span><span>${esc(t(k))}</span></li>`).join("")}</ul>`;
}
function errHtml(P) {
  return `<p class="err"${P.err ? "" : " hidden"}>${ui.icon("alert", "sm")}<span class="et">${P.err ? esc(errText(P)) : ""}</span></p>`;
}
function renderPanel() {
  const el = $("obp"), P = S.panel;
  addp.hidden = !P.open;
  const showHd = P.open && (P.mode === "edit" || S.entries.length > 0);
  $("addp-hd").hidden = !showHd;
  if (P.open && showHd) $("addp-title").textContent = P.mode === "edit" ? t("ob.edit") : t("ob.add");
  if (!P.open) { el.innerHTML = ""; return; }
  const a = P.a, c = P.c, login = isLoginConn(c), custom = c === CUSTOM;
  let h = "";
  if (P.mode === "add") {
    h += `<span class="seg-k">${esc(t("ob.seg.agent"))}</span><div class="ui-seg full" id="agseg">${AG_IDS.map((k) => `<button type="button" data-v="${k}" aria-pressed="${k === a}">${brandOf(AGENT_ICON[k])}<span>${esc(AGENT_NAME[k])}</span></button>`).join("")}</div>`;
    const choices = AGENT_CONNS[a].map((k) => {
      const info = k === CUSTOM ? null : PROV[k];
      const name = k === CUSTOM ? t("pt.conn.custom") : info.name;
      const sub = k === CUSTOM ? t(a === "cc" ? "pt.cu.anthropic" : "pt.cu.openai")
        : isLoginConn(k) ? (installed(a) ? t("pt.conn.login.sub") : t("pt.notInstalled"))
        : t("pt.conn.key.sub");
      return `<button class="st-choice" type="button" role="radio" data-v="${k}" aria-checked="${k === c}" tabindex="${k === c ? 0 : -1}" data-press data-press-scale="--press-row"><span class="mk">${brandOf(k === CUSTOM ? "custom" : info.icon)}</span><span class="tx"><span class="lb">${esc(name)}</span><span class="sub">${esc(sub)}</span></span><span class="ck">${ui.icon("check")}</span></button>`;
    }).join("");
    h += `<span class="seg-k">${esc(t("ob.seg.conn"))}</span><div class="mk-choices" role="radiogroup">${choices}</div>`;
  }
  const inst = installed(a);
  if (!inst) {
    h += installBox(a);
  } else if (login) {
    const cli = cliOf(a), lg = cli?.login;
    const hint = lg?.loggedIn ? f("pt.conn.login.hint", { agent: AGENT_NAME[a] })
      : cli?.loginCommand ? f("pt.conn.login.missing", { agent: AGENT_NAME[a], cmd: cli.loginCommand })
      : f("pt.conn.login.hint", { agent: AGENT_NAME[a] });
    h += `<div class="kf"><div class="kf-top"><label class="kl">${esc(PROV[c].name)}</label></div><p class="kt">${esc(hint)}</p>${loginStl(lg)}<div class="kf-row end"><button class="ui-btn tb go" type="button" data-variant="pri" data-act="verify"><span class="gl">${esc(t("pt.key.test"))}</span></button></div>${errHtml(P)}</div>`;
  } else if (custom) {
    const ref = P.mode === "edit" ? P.editKey : null;
    const hasKey = !!(ref && S.saved[ref]);
    h += `<div class="kf"><div class="kf-top"><label class="kl">${esc(t("ob.cu.url"))}</label></div><input class="ui-field mono" type="url" data-f="url" value="${esc(P.url)}" placeholder="https://…/v1" autocomplete="off" spellcheck="false">
      <div class="kf-top"><label class="kl">${esc(t("ob.cu.key"))}</label></div><div class="kf-row"><div class="ui-field keyf"><input type="password" data-f="key" value="${esc(P.key)}" placeholder="${esc(hasKey ? t("pt.key.change") : t("ob.key.ph"))}" autocomplete="off" spellcheck="false"><button class="ui-btn paste" data-size="sm" data-icon="paste" type="button" data-tip aria-label="${esc(t("ob.key.paste"))}"></button></div></div>
      <div class="kf-top"><label class="kl">${esc(t("ob.cu.model"))}</label></div><div class="kf-row"><input class="ui-field mono mdl" type="text" data-f="model" value="${esc(P.model)}" placeholder="${esc(t("pt.model.ph"))}" autocomplete="off" spellcheck="false"><button class="ui-btn tb go" type="button" data-variant="pri" data-act="verify"><span class="gl">${esc(t("pt.key.test"))}</span></button></div>
      ${checksHtml(P, false)}${errHtml(P)}</div>`;
  } else {
    const secret = PROV[c].secret, saved = S.saved[secret] || "", useSavedKey = P.mode === "add" && !!saved && !P.own;
    const link = saved && P.mode === "add" ? "" : `<a class="lnk" href="${esc(PROV[c].url)}" target="_blank" rel="noopener" data-press data-press-scale="--press-chip">${esc(t("pt.key.make"))}${ui.icon("external", "sm")}</a>`;
    const alt = P.mode === "add" && saved ? `<button class="ui-btn tb alt" type="button" data-size="sm" data-act="${useSavedKey ? "own" : "saved"}"><span>${esc(t(useSavedKey ? "pt.key.other" : "pt.key.saved"))}</span></button>` : "";
    const top = `<div class="kf-top"><label class="kl">${esc(f("ob.key.label", { prov: PROV[c].name }))}</label>${alt}${link}</div>`;
    const row = useSavedKey
      ? `<div class="kf-row"><div class="ui-field savedf">${savedKey(saved)}</div><button class="ui-btn tb go" type="button" data-variant="pri" data-act="verify"><span class="gl">${esc(t("pt.key.test"))}</span></button></div>`
      : `<div class="kf-row"><div class="ui-field keyf"><input type="password" data-f="key" value="${esc(P.key)}" placeholder="${esc(t("ob.key.ph"))}" autocomplete="off" spellcheck="false" aria-label="${esc(f("ob.key.label", { prov: PROV[c].name }))}"><button class="ui-btn paste" data-size="sm" data-icon="paste" type="button" data-tip aria-label="${esc(t("ob.key.paste"))}"></button></div><button class="ui-btn tb go" type="button" data-variant="pri" data-act="verify"><span class="gl">${esc(t("pt.key.test"))}</span></button></div>`;
    h += `<div class="kf">${top}${row}<p class="msg key-msg" hidden>${ui.icon("alert", "sm")}<span>${esc(t("ob.key.empty"))}</span></p>${checksHtml(P, true)}${errHtml(P)}</div>`;
  }
  el.innerHTML = h;
  ui.mount(el);
  wirePanel();
  syncPanel();
}
function panelHasValue() {
  const P = S.panel, c = P.c;
  if (isLoginConn(c)) return true;
  if (c === CUSTOM) {
    const ref = P.mode === "edit" ? P.editKey : null;
    return !!(P.url.trim() && P.model.trim() && (P.key.trim() || (ref && S.saved[ref])));
  }
  const secret = PROV[c].secret;
  return (P.mode === "add" && !!S.saved[secret] && !P.own) || !!P.key.trim();
}
function syncPanel() {
  const P = S.panel; if (!P.open) return;
  const el = $("obp");
  const canVerify = installed(P.a) && panelHasValue() && !P.busy;
  qa(".go", el).forEach((go) => {
    setDis(go, !canVerify);
    const gl = q(".gl", go); if (gl) gl.textContent = t(P.busy ? "pt.testing" : P.err ? "pt.key.retry" : "pt.key.test");
  });
  const checks = q(".checks", el);
  if (checks) {
    checks.hidden = !(P.busy || P.err);
    qa("li", checks).forEach((li, i) => {
      const s = P.chk[i] || "wait"; li.dataset.s = s;
      const want = { ok: "check", run: "spin", bad: "alert", wait: "spin" }[s];
      const ci = q(".ci", li);
      if (ci && ci.dataset.s !== s) {
        ci.dataset.s = s; ci.innerHTML = ui.icon(want, "sm");
        ci.__spin?.stop(); ci.__spin = null;
        if (s === "run" && !ui.reduce) ci.__spin = ui.animate(ci.firstElementChild, { rotate: 360 }, { duration: ui.sec("--dur-orbit") / 3, repeat: Infinity, ease: "linear" });
      }
    });
  }
  const err = q(".err", el);
  if (err) { err.hidden = !P.err; const et = q(".et", err); if (et) et.textContent = P.err ? errText(P) : ""; }
  const msg = q(".key-msg", el);
  if (msg) msg.hidden = !showKeyHint({ needKey: P.needKey, busy: P.busy, hasValue: panelHasValue(), connected: connected() });
  const keyf = q(".keyf", el);
  if (keyf) keyf.toggleAttribute("data-bad", !!P.err && (P.err === "key" || P.err === "login"));
}
function wirePanel() {
  const el = $("obp"), P = S.panel;
  const segEl = $("agseg");
  if (segEl) {
    const center = () => { const b = segEl.querySelector('button[aria-pressed="true"]'); if (b) segEl.scrollLeft = Math.max(0, b.offsetLeft - (segEl.clientWidth - b.offsetWidth) / 2); };
    ui.segmented(segEl, (v) => {
      if (P.busy || v === P.a) return;
      P.a = v; if (!AGENT_CONNS[v].includes(P.c)) P.c = defaultConn(v);
      Object.assign(P, { err: null, chk: [null, null], own: false, key: "", url: "", model: "", needKey: false });
      renderPanel(); ui.sfx("tick");
    });
    center(); requestAnimationFrame(center);
  }
  qa(".mk-choices .st-choice", el).forEach((b) => b.addEventListener("click", () => {
    if (P.busy || b.getAttribute("aria-checked") === "true") return;
    P.c = b.dataset.v;
    Object.assign(P, { err: null, chk: [null, null], own: false, key: "", url: "", model: "", needKey: false });
    renderPanel(); ui.sfx("tick");
  }));
  qa(".mk-choices", el).forEach((g) => g.addEventListener("keydown", (e) => {
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const bs = qa(".st-choice", g), i = bs.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const n = bs[(i + (e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1) + bs.length) % bs.length];
    n.focus(); n.click();
  }));
  qa("[data-f]", el).forEach((inp) => {
    inp.addEventListener("input", () => {
      P[inp.dataset.f] = inp.value;
      if (P.err) { P.err = null; }
      P.needKey = false;
      syncPanel();
    });
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); verifyPanel(); } });
  });
  qa(".paste", el).forEach((b) => b.addEventListener("click", async () => {
    if (P.busy) return;
    const inp = q('[data-f="key"]', b.closest(".keyf") || el);
    try { const v = (await navigator.clipboard.readText()).trim(); if (v && inp) { inp.value = v; P.key = v; P.err = null; P.needKey = false; ui.sfx("tick"); syncPanel(); } } catch { /* 読めなければ欄に焦点だけ */ }
    inp?.focus({ preventScroll: true });
  }));
  qa('[data-act="verify"]', el).forEach((b) => b.addEventListener("click", () => { if (b.getAttribute("aria-disabled") !== "true") verifyPanel(); }));
  qa('[data-act="own"], [data-act="saved"]', el).forEach((b) => b.addEventListener("click", () => {
    P.own = b.dataset.act === "own"; P.key = ""; P.err = null; P.needKey = false;
    renderPanel(); ui.sfx("tick");
    q('[data-f="key"]', $("obp"))?.focus({ preventScroll: true });
  }));
  qa('[data-act="copy"]', el).forEach((b) => b.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(b.dataset.cmd); } catch { /* 読めない環境では何もしない */ }
    const old = b.textContent; b.textContent = t("pt.install.copied"); ui.bulge(b); ui.sfx("done");
    await wait("--dur-beat", 1.2); if (b.isConnected) b.textContent = old;
  }));
}
function focusFirstField() {
  const el = $("obp");
  (q("[data-f]", el) || q('[data-act="verify"]', el) || q(".st-choice", el))?.focus({ preventScroll: true });
}
function renderList() {
  const box = $("agents");
  box.hidden = S.entries.length === 0;
  box.innerHTML = S.entries.map((e) => {
    const k = entryKey(e), login = isLoginConn(e.c), custom = isCustomConn(e.c);
    const st = e.st === "stopped" ? `<p class="st-stl bad">${esc(f("ob.stop.any", { prov: connName(e.c) }))}</p>`
      : login ? loginStl(cliOf(e.a)?.login)
      : custom ? stl({ st: "ok", ms: e.ms }, `<span class="tl">${sep}<span class="mask">${esc(hostOf(S.custom[e.c]?.url || ""))}</span></span>`)
      : stl({ st: "ok", ms: e.ms, tail: e.tail });
    return `<div class="ag" data-k="${esc(k)}">${mark(e.c)}<span class="tx"><span class="nm">${esc(agName(e))}</span><span class="md">${esc(modelOf(e))}</span></span>
      <span class="act">${login ? "" : `<button class="ui-btn tb" data-size="sm" type="button" data-act="edit">${esc(t("ob.edit"))}</button>`}</span><div class="ag-st">${st}</div></div>`;
  }).join("");
  qa('[data-act="edit"]', box).forEach((b) => b.addEventListener("click", () => openEdit(b.closest(".ag").dataset.k)));
}
function renderAgents() {
  $("agent-h").textContent = t(S.again ? "ob.again.h" : "ob.agent.h");
  renderList();
  const P = S.panel;
  addrow.hidden = !(S.entries.length > 0 && !P.open);
  renderPanel();
  renderRoute();
  renderFoot();
}
function openEdit(key) {
  const e = S.entries.find((x) => entryKey(x) === key); if (!e) return;
  const custom = isCustomConn(e.c);
  S.panel = { open: true, mode: "edit", editKey: key, a: e.a, c: e.c, err: null, busy: false, chk: [null, null], own: true, url: custom ? S.custom[e.c]?.url || "" : "", model: custom ? S.custom[e.c]?.model || "" : "", key: "", needKey: false };
  renderAgents(); ui.sfx("tick");
  requestAnimationFrame(focusFirstField);
}
function closePanel() {
  const P = S.panel;
  if (P.mode === "edit") S.panel = { ...panelInit(), open: false };
  else S.panel = { ...panelInit(), open: false, a: P.a, c: P.c };
  renderAgents();
  if (S.entries.length > 0) q("#addrow")?.focus({ preventScroll: true });
}
function openAdd() {
  const a = defaultAgent();
  S.panel = { ...panelInit(), open: true, mode: "add", a, c: defaultConn(a) };
  renderAgents(); ui.sfx("tick");
  requestAnimationFrame(focusFirstField);
}
// 確かめて、つながったら一覧に足す（止まったアカウントは理由付きで残す）
async function verifyPanel() {
  const P = S.panel;
  if (P.busy || !P.open || !installed(P.a)) return;
  const a = P.a, c = P.c, editing = P.mode === "edit";
  const login = isLoginConn(c), custom = c === CUSTOM;
  const secret = !login && !custom ? PROV[c].secret : null;
  const savedTail = secret ? S.saved[secret] || "" : "";
  const useSavedKey = !!secret && !editing && !!savedTail && !P.own;
  const value = P.key.trim();
  if (!login && !custom && !useSavedKey && !value) { P.needKey = true; syncPanel(); focusFirstField(); return; }
  if (custom && !panelHasValue()) return;
  P.busy = true; P.err = null; P.needKey = false;
  P.chk = login ? [] : custom ? ["run"] : ["run", null];
  syncPanel(); live.textContent = t("pt.testing");
  if (!S.woke && !S.entries.length) ch.setState("thinking");
  const id = ++S.run, alive = () => id === S.run;
  let r, issue = null, tail = "", c2 = c, ms = null;
  try {
    if (SHOT) { await wait("--dur-ob-check", .5); r = { ok: true, ms: 470 }; }
    else if (login) {
      r = await testAgent(profileOf(a, c));
    } else if (custom) {
      const ref = editing ? P.editKey : newCustomRef();
      const url = P.url.trim(), model = P.model.trim();
      const prof = profileOf(a, CUSTOM, { id: (editing && S.custom[ref]?.id) || `custom-${AGENT_KIND[a]}-${rand4().toLowerCase()}`, name: hostOf(url) || t("pt.conn.custom"), url, model, secretRef: ref });
      r = await testAgent(prof, value || undefined);
      issue = r.error === "billing" ? String(r.message || "").split(".").pop() : null;
      if (r.ok || issue) {
        if (value) await api.invoke("secrets:set", { name: ref, value }).catch(() => { r = { ok: false, error: "net" }; issue = null; });
        if (r.ok || issue) {
          tail = value ? (value.length >= 8 ? value.slice(-4) : "") : (S.saved[ref] || "");
          S.custom[ref] = { ...(S.custom[ref] || {}), name: prof.name, url, model, secretRef: ref, family: a === "cc" ? "anthropic" : "openai", id: prof.id, agent: a };
          S.saved[ref] = tail;
          c2 = ref;
        }
      }
    } else if (useSavedKey) {
      r = await verifySaved(c);
      tail = savedTail;
    } else {
      r = await verifyKey(c, value);
      issue = r.issue || null;
      tail = r.tail || savedTail || (value.length >= 8 ? value.slice(-4) : "");
      if (r.ok || issue) S.saved[secret] = tail;
    }
  } catch { r = { ok: false, error: "net" }; }
  if (!alive()) return;
  P.busy = false;
  if (login) {
    if (r.ok) { if (S.cli[AGENT_KIND[a]]) S.cli[AGENT_KIND[a]] = { ...S.cli[AGENT_KIND[a]], login: { loggedIn: true, account: null } }; }
    else { if (S.cli[AGENT_KIND[a]]) S.cli[AGENT_KIND[a]] = { ...S.cli[AGENT_KIND[a]], login: { loggedIn: false } }; }
  }
  if (!r.ok && !issue) {
    P.err = r.error || "net";
    if (login) P.chk = [];
    else if (custom) P.chk = ["bad"];
    else if (r.stage === 0 || P.err === "key") P.chk = ["bad", null];
    else P.chk = ["ok", "bad"];
    P.key = "";
    const inp = q('[data-f="key"]', $("obp")); if (inp) inp.value = "";
    syncPanel();
    if (!S.woke) ch.setState("off");
    ui.sfx("off");
    const k = q(".keyf", $("obp")), a2 = ui.num("--sz-shake");
    if (k && !ui.reduce) ui.animate(k, { x: [0, -a2, a2, -a2 * .6, a2 * .6, 0] }, { duration: ui.sec("--dur-slow") });
    live.textContent = errText(P);
    return;
  }
  if (!login && !custom) P.chk = ["ok", "ok"];
  else if (custom) P.chk = ["ok"];
  syncPanel();
  if (!issue) await wait("--dur-ob-check", .5); if (!alive()) return;
  const entry = { a, c: c2, st: issue ? "stopped" : "ok", ...(issue ? { issue } : {}), tail, ms: issue ? null : (r.ms ?? null) };
  const before = S.entries.length;
  if (editing) {
    const i = S.entries.findIndex((e) => entryKey(e) === P.editKey);
    if (i >= 0) S.entries[i] = { ...S.entries[i], ...entry };
    else S.entries.push(entry);
  } else if (S.entries.some((e) => entryKey(e) === entryKey(entry))) {
    S.entries = S.entries.map((e) => entryKey(e) === entryKey(entry) ? { ...e, ...entry } : e);
  } else S.entries.push(entry);
  P.key = ""; P.err = null; P.open = false; P.mode = "add"; P.editKey = null; P.own = false; P.url = ""; P.model = "";
  S.panel = { ...panelInit(), ...P };
  saveAgents(); saveProgress();
  renderAgents();
  const row = $("agents").querySelector(`.ag[data-k="${CSS.escape(entryKey(entry))}"]`);
  if (row && !editing) ui.bulge(row, 1.01);
  if (issue) {
    if (!S.woke) ch.setState("off");
    ui.sfx("off");
    live.textContent = f("ob.stop.any", { prov: connName(entry.c) });
    return;
  }
  if (!editing) live.textContent = f("ob.added", { name: agName(entry) });
  if (!S.woke) {
    S.woke = true; ch.setState("on"); ui.sfx("on"); ui.bulge(charEl, 1.06);
    await say(S.again ? t("ob.say.back") : f("ob.say.wake", { name: S.name }));
  } else {
    ch.setState("on"); ui.sfx("done");
    if (!editing && before === 1) say(t("ob.say.route"));
  }
}
// 振り分け：足した順に並ぶ（1 つ目は全部の段、PC 操作は画像を読めるものだけ）
function chips(list) {
  const first = list.find((e) => e.st === "ok");
  return list.map((e) => e.st === "stopped"
    ? `<span class="chip off">${esc(agName(e))}<span class="cs">${esc(t("ob.stop"))}</span></span>`
    : `<span class="chip${e === first ? " first" : ""}">${esc(agName(e))}</span>`).join("");
}
let routeKey = "";
function renderRoute(stagger = false) {
  const show = S.entries.length >= 2 && !S.again;
  const key = S.entries.map((e) => entryKey(e) + e.st).join(",") + A.i18n.lang + fw().modelName + Object.keys(S.custom).length;
  if (!show) { route.hidden = true; routeKey = ""; return; }
  const was = route.hidden; route.hidden = false;
  if (key === routeKey) return; routeKey = key;
  const pcList = S.entries.filter((e) => connOf(e.c, S.custom).img !== false);
  tiers.innerHTML = ["light", "normal", "heavy"].map((k) => `<div class="tier"><dt>${t("pt.tier." + k)}</dt><dd>${chips(S.entries)}</dd></div>`).join("")
    + `<div class="tier pc"><dt>${t("pt.tier.pc")}</dt><dd>${chips(pcList)}</dd></div>`;
  ui.mount(tiers);
  if (stagger || was) {
    const rows = [...tiers.children];
    ui.animate(rows, ui.reduce ? { opacity: [0, 1] } : { opacity: [0, 1], y: [ui.num("--sz-rise"), 0] }, { ...ui.spring("pop"), delay: ui.stagger(ui.sec("--dur-stagger") * 2) });
  }
}

/** エージェントの一覧と振り分けの順を設定に書く。2 回目（again）は足したものを消さない */
async function saveAgents() {
  if (SHOT || !S.settings) return;
  const agents = [...(S.settings.agents || [])];
  const ensure = (e) => {
    let prof;
    if (isCustomConn(e.c)) {
      const info = S.custom[e.c];
      const hit = agents.find((p) => pairOf(p)?.c === e.c);
      if (hit && info) {
        prof = { ...hit, name: info.name, label: `${AGENT_NAME[e.a]} · ${info.name}`, baseUrl: info.url, model: info.model };
        agents[agents.indexOf(hit)] = prof;
      } else prof = agents.find((p) => pairOf(p)?.c === e.c) || profileOf(e.a, CUSTOM, info);
    } else { const want = profileOf(e.a, e.c); prof = agents.find((p) => p.id === want?.id) || want; }
    if (prof && !agents.some((p) => p.id === prof.id)) agents.push(prof);
    return prof;
  };
  const ids = S.entries.map((e) => ensure(e).id);
  const pcIds = S.entries.filter((e) => connOf(e.c, S.custom).img !== false).map((e) => ensure(e).id);
  const tiersOut = { light: ids, normal: ids, heavy: ids };
  try { S.settings = await api.invoke("settings:set", S.again ? { agents } : { agents, routing: { ...S.settings.routing, tiers: tiersOut, pc: pcIds } }); } catch { /* 保存できなくても手順は進める */ }
}

/** 途中のページを設定に覚える（起動し直しても続きから。画面写し・2 回目は書かない） */
function saveProgress() {
  if (SHOT || S.again || !S.settings) return;
  const onboarding = progressFromState(S);
  S.settings = { ...S.settings, onboarding };
  api.invoke("settings:set", { onboarding }).catch(() => {});
}

addrow.addEventListener("click", () => openAdd());
$("addx").addEventListener("click", () => { if (!S.panel.busy) closePanel(); });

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
  $("mac").hidden = S.os !== "mac";
  ["stt", "op"].forEach((k) => {
    const x = S.dl[k], row = document.querySelector(`.dl[data-k="${k}"]`);
    row.hidden = !x.items.length;
    const size = f("ob.dl.total", { b: gb(rowBytes(x)).toFixed(k === "op" ? 2 : 1) });
    const label = x.items[0]?.label;
    row.querySelector(".sub").textContent = (label && k === "stt" ? `${label} · ` : "") + size + (k === "stt" && S.gpu === "none" ? ` · ${t("ob.dl.nogpu")}` : "");
  });
  $("p-trust").querySelector(".dl")?.closest(".blk")?.toggleAttribute("hidden", !S.dl.stt.items.length && !S.dl.op.items.length);
  renderDl(true);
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
      if (S.panel.open) { S.panel.needKey = true; syncPanel(); focusFirstField(); ui.bulge(q(".key-msg", $("obp")) || $("obp"), 1.04); }
      else if (!$("addrow").hidden) { ui.bulge($("addrow"), 1.04); $("addrow").focus(); }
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
  const items = [plate, $("hello").querySelector(".tag"), $("go")];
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
  await go("agent", { instant: true });
  startDl();   // O-19：「はじめる」の後に裏で始める
  requestAnimationFrame(focusFirstField);
}
$("go").addEventListener("click", start);

// ---------- 終わり：キャラが右下の星に収まり、窓が閉じる ----------
async function finish(instant = false) {
  const id = ++S.run, alive = () => id === S.run;
  stopSpeech(); S.preview = false;
  const line = S.again ? t("ob.say.ready") : t("ob.say.done");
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

// ---------- 2 回目（キーが使えなくなった） ----------
function enterAgain() {
  S.again = true; S.woke = false; S.phase = "flow"; S.step = "agent";
  S.entries = [];
  S.panel = { ...panelInit(), a: defaultAgent() };
  S.panel.c = defaultConn(S.panel.a);
  renderPhase(true); go("agent", { instant: true });
  renderChar(); renderAgents();
  ch.setState("off");
  requestAnimationFrame(focusFirstField);
}

// ---------- 画面写しの状態（?state=。保存しない） ----------
function fixtureCli(installedMap = {}) {
  const mk = (kind, login, cmd, url) => ({ installed: installedMap[kind] !== false, ...(login ? { login: { loggedIn: true, account: null } } : {}), ...(cmd ? { loginCommand: cmd } : {}), installUrl: url, ...(kind === "codex" ? { installCommand: "curl -fsSL https://chatgpt.com/codex/install.sh | sh" } : {}), ...(kind === "claude-code" ? { installCommand: "curl -fsSL https://claude.ai/install.sh | bash" } : {}) });
  S.cli = {
    "claude-code": mk("claude-code", true, "claude", "https://code.claude.com/docs/en/setup"),
    codex: mk("codex", false, null, "https://developers.openai.com/codex/cli/"),
    opencode: mk("opencode", false, null, "https://opencode.ai/docs/"),
    antigravity: mk("antigravity", true, "agy", "https://antigravity.google/docs/cli/install/"),
    devin: mk("devin", true, "devin auth login", "https://docs.devin.ai/cli"),
    grok: mk("grok", true, "grok login", "https://x.ai/cli"),
  };
}
function connectFirst() {
  S.entries = [{ a: "cc", c: "fw", st: "ok", tail: "Q7k2", ms: 380 }];
  S.saved.FIREWORKS_API_KEY = "Q7k2"; S.woke = true; ch.setState("on");
  S.panel = { ...panelInit(), open: false };
}
function preset(v) {
  const [main, sub = "default"] = v.split("-");
  const qAg = P.get("ag"), qCn = P.get("cn");
  fixtureCli(P.get("missing") ? { [P.get("missing")]: false } : {});
  if (main === "again") { enterAgain(); sayNow(t("ob.say.again")); return; }
  S.phase = "flow"; renderPhase(true);
  if (main === "done") { connectFirst(); S.seen = new Set(ORDER); go("trust", { instant: true }); renderChar(); finish(true); return; }
  if (main === "agent") {
    const cnMap = { login: "login", anthropic: "an", an: "an", openrouter: "or", or: "or", fireworks: "fw", fw: "fw", openai: "oa", oa: "oa", custom: "cu", cu: "cu", ag: "ag", dv: "dv", gk: "gk" };
    const c = cnMap[qCn] || "an", a = qAg && AGENT_IDS.includes(qAg) ? qAg : "cc";
    S.panel = { ...panelInit(), open: true, a, c: AGENT_CONNS[a].includes(c) ? c : defaultConn(a) };
    if (sub === "failed") {
      S.panel.err = P.get("fail") || "key";
      S.panel.chk = S.panel.err === "model" ? ["ok", "bad"] : S.panel.err === "login" ? [] : ["bad", null];
      if (S.panel.c !== "login") S.panel.key = "";
    }
    if (sub === "stopped") {
      const issue = P.get("fail") || "billing";
      S.entries = [{ a: "cc", c: "fw", st: "stopped", issue, tail: "Q7k2" }];
      S.saved.FIREWORKS_API_KEY = "Q7k2";
      S.panel.open = false;
      const w = P.get("with");
      if (w && w !== "fw" && PROV[w]) { S.entries.push({ a: PROV[w].agentKey || "cc", c: w, st: "ok", tail: "9dLe", ms: 540 }); S.saved[PROV[w].secret] = "9dLe"; S.woke = true; ch.setState("on"); sayNow(f("ob.say.wake", { name: S.name })); }
    }
    if (["done", "more", "routed", "add"].includes(sub)) { connectFirst(); sayNow(f("ob.say.wake", { name: S.name })); }
    if (sub === "routed") { S.entries.push({ a: "cx", c: "CUSTOM_DEMO1_API_KEY", st: "ok", ms: 720, tail: "x81P" }); S.custom.CUSTOM_DEMO1_API_KEY = { name: "社内の API", url: "https://llm.example.com/v1", model: "qwen3-coder-480b", family: "openai", secretRef: "CUSTOM_DEMO1_API_KEY", id: "custom-codex-demo", agent: "cx" }; S.saved.CUSTOM_DEMO1_API_KEY = "x81P"; sayNow(t("ob.say.route")); }
    if (sub === "add" || sub === "more") {
      S.entries = [{ a: "cc", c: "an", st: "ok", tail: "m4Xa", ms: 610 }, { a: "cx", c: "CUSTOM_DEMO1_API_KEY", st: "ok", ms: 720, tail: "x81P" }];
      S.custom.CUSTOM_DEMO1_API_KEY = { name: "社内の API", url: "https://llm.example.com/v1", model: "qwen3-coder-480b", family: "openai", secretRef: "CUSTOM_DEMO1_API_KEY", id: "custom-codex-demo", agent: "cx" };
      S.saved.ANTHROPIC_API_KEY = "m4Xa"; S.saved.CUSTOM_DEMO1_API_KEY = "x81P";
      S.panel = { ...panelInit(), open: true, a: "cc", c: "an" };
      if (sub === "more") { S.entries = S.entries.slice(0, 1); S.panel = { ...panelInit(), open: true, a: "cx", c: "cu" }; }
      if (qCn && cnMap[qCn] && AGENT_CONNS[S.panel.a].includes(cnMap[qCn])) S.panel.c = cnMap[qCn];
      if (qAg && AGENT_IDS.includes(qAg)) { S.panel.a = qAg; if (!AGENT_CONNS[qAg].includes(S.panel.c)) S.panel.c = defaultConn(qAg); }
    }
    go("agent", { instant: true }); renderChar(); renderAgents();
    startDl(); return;
  }
  connectFirst(); S.seen = new Set(ORDER);
  if (main === "char") { go("char", { instant: true }); renderChar(); renderAgents(); requestAnimationFrame(() => voiceSeg.pick(S.voice, true)); sayNow(t("ob.say.char")); startDl(); return; }
  if (main === "trust") {
    if (P.get("os") === "mac") { S.os = "mac"; S.mac = { acc: "ok", scr: "no", mic: "no" }; }   // 写し用：1 つ許可済み・1 つ未許可
    go("trust", { instant: true }); renderChar(); renderAgents(); startDl(); renderTrust();
    sayNow(f("ob.say.trust", { kbd: stopKbd() }));
  }
}

// ---------- そのほか ----------
// Esc は読み上げを止めるだけ（この窓に焦点があるとき）。AI の作業を止めるのは Ctrl+Alt+Esc と星を押すこと（親の判断 12/17）
addEventListener("keydown", (e) => { if (e.key === "Escape") { stopSpeech(); if (S.preview) { S.preview = false; renderChar(); } } });
addEventListener("resize", () => { placeSide(true); renderSteps(true); });
addEventListener("albireo:lang", () => {
  routeKey = ""; renderAgents(); renderChar(); renderTrust(); renderSteps(true);
  if (S.phase === "done") sayNow(S.again ? t("ob.say.ready") : t("ob.say.done"), bcap);
});
// 明暗・言葉（あいさつの画面の右上。デモを英語で始められるように）。画面写しでは書かない
$("prefs").innerHTML = prefs();
wirePrefs($("prefs"), (p) => { if (!SHOT) api.invoke("settings:set", p).then((s) => { S.settings = s; }).catch(() => {}); });
api.on("settings:changed", (s) => { if (!SHOT) applyTheme(s); });   // 設定の窓で変えた明暗・言葉もここに効かせる
// 字の形（Web フォント）が後から来ると手順の幅が変わる。印を置き直す
document.fonts?.ready.then(() => renderSteps(true));
new ResizeObserver(() => { if (!flow.hidden) renderSteps(true); }).observe(steps.querySelector("ol"));

function applyLook(s) {
  if (!s) return;
  applyTheme(s);
  S.name = s.character?.name || "Albireo";
  S.voice = s.character?.voice || "soft";
  S.look = s.character?.look || "gold";
}

// 途中のページから続ける（設定に覚えた進み具合を戻す。鍵の末尾は secrets:list の値を使う）
function resume(prog) {
  S.entries = prog.agents.map((k) => {
    const i = k.indexOf(":"), a = k.slice(0, i), c = k.slice(i + 1);
    const issue = prog.stopped?.[k];
    const tail = isCustomConn(c) ? S.saved[c] || "" : isLoginConn(c) ? "" : S.saved[PROV[c]?.secret] || "";
    return issue ? { a, c, st: "stopped", issue, tail } : { a, c, st: "ok", tail, ms: null };
  });
  S.seen = new Set(prog.seen);
  if (prog.name !== undefined) S.name = prog.name;
  if (prog.voice) S.voice = prog.voice;
  if (prog.look) S.look = prog.look;
  S.panel = { ...panelInit(), open: S.entries.length === 0, a: defaultAgent() };
  S.panel.c = defaultConn(S.panel.a);
  if (connected()) { S.woke = true; ch.setState("on"); }
  S.phase = "flow";
  renderPhase(true);
  flow.hidden = false;
  renderAgents();
  go(prog.step, { instant: true, speak: false, save: false });
  renderChar();
  startDl();
}

async function boot() {
  const [settings, env, perms, st, route, , secrets] = await Promise.all([
    api.invoke("settings:get").catch(() => null),
    api.invoke("settings:env").catch(() => ({ platform: api.platform, gpu: true })),
    api.invoke("settings:macPerms").catch(() => ({ acc: false, scr: false, mic: false })),
    api.invoke("onboarding:state").catch(() => ({ again: false })),
    SHOT ? null : api.invoke("agent:fireworks"),
    null,
    SHOT ? null : api.invoke("secrets:list").catch(() => []),
    loadDownloads(),
  ]);
  S.settings = settings;
  claudeInstalled = route?.claudeInstalled ?? true;
  applyLook(settings);
  readCustomFromSettings(settings);
  S.os = env.platform === "darwin" ? "mac" : "win";
  S.gpu = env.gpu ? "nvidia" : "none";
  S.mac = { acc: perms.acc ? "ok" : "no", scr: perms.scr ? "ok" : "no", mic: perms.mic ? "ok" : "no" };
  if (secrets) S.saved = Object.fromEntries(secrets.map((x) => [x.name, x.hint]));
  // CLI の有無とログインは CLI を起こして確かめるので、最初の表示を待たせない（届いたら描き直す）
  if (!SHOT) api.invoke("agent:cli").catch(() => null).then((info) => {
    if (!info) return;
    applyCli(info);
    if (S.phase === "flow" && S.step === "agent" && !S.panel.busy) renderAgents();
  });
  const want = P.get("state") || (st.again ? "again" : "hello");
  if (want === "hello") {
    // 前回の途中（あいさつを過ぎたページ）が残っていれば、そこから続ける
    const prog = sanitizeProgress(settings?.onboarding);
    if (prog) { resume(prog); return; }
    S.panel = { ...panelInit(), a: "cc", c: "an" };
    renderAgents(); renderChar();
    renderPhase(true); intro();
    return;
  }
  if (!SHOT) S.panel = { ...panelInit(), a: "cc", c: "an" };
  renderAgents(); renderChar();
  preset(want);
}
renderPhase(true);
boot();
