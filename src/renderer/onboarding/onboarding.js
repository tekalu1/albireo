// Albireo のオンボーディング（初回の起動）。持ち主：単位 F。
// モックの最終版（mockups/onboarding/onboarding.js 12/17 3:30）の動きを写し、中身を本物の IPC に替えた。
// 流れ：あいさつ → エージェント（キーを確かめると、キャラが目を覚ます）→ 名前・声・見た目 → 操作の権限（同意）
//       → キャラが右下の星に収まり、窓が閉じて始まる。
// - キーは secrets:test で「キー → モデルの応答」の 2 段で確かめ、通ったら secrets:set で保存する（safeStorage）。
//   値は画面に残さない（確かめた後は欄を空にし、「••••••••＋末尾 4 文字」だけ出す）。ログにも出さない。
// - ダウンロードは onboarding:downloads（C・D の口を F が束ねたもの）。「はじめる」の後に裏で始める。
// - ?state=again：2 回目の起動で使えるエージェントが無いとき（O-22）。ほかの ?state= は画面写し用（保存しない）。
// 秒・px は書かない（tokens.css と tokens.onboarding.css から読む。tools/lint-ui.py）。
// 接続先の表・印・状態の行・色の丸・言葉（pt.*）は設定と共通（foundation/setup/parts.js）。
import { previewVoice } from "../voice/preview";
import { addIcons, PROV, PROFILE, profileOf, savedKey, prefs, wirePrefs, esc, mask, modelOf as connModel, stl, stat, looks, wireLooks, applyTheme } from "../foundation/setup/parts.js";
import { defaultFireworks, fireworksDisplay, fireworksIssue } from "@shared/agent";
import { progressFromState, sanitizeProgress, nextDisabled, showKeyHint, addRowVisible } from "./progress.js";

const A = window.Albireo, ui = A.ui, P = ui.params;
const api = window.albireo;
const $ = (id) => document.getElementById(id);
const t = (k) => A.i18n.t(k);
const f = (k, v = {}) => t(k).replace(/\{(\w+)\}/g, (_, x) => v[x] ?? "");
const wait = (name = "--dur-beat", k = 1) => new Promise((r) => setTimeout(r, ui.sec(name) * 1000 * k));
const html = (s) => { const d = document.createElement("template"); d.innerHTML = s.trim(); return d.content.firstElementChild; };
const SHOT = P.get("state") && P.get("state") !== "again";   // 画面写しの状態（保存しない）

addIcons();

// 足せる組は設定と同じ（AGENT_CONNS）：Claude Code＋Anthropic/OpenRouter、Codex＋OpenAI、OpenCode＋OpenRouter。
// oc は OpenCode・OpenRouter の組（接続先とキーは or と同じ）
const OB = { ...PROV, oc: { ...PROV.or, mk: "OC", agent: "OpenCode", short: "OpenCode" } };
const PRO = { ...PROFILE, oc: () => profileOf("oc", "or") };
let claudeInstalled = true;
const fw = () => fireworksDisplay(defaultFireworks(S.settings?.agents ?? []), claudeInstalled, A.i18n.lang);
const modelOf = (p) => p === "fw" ? fw().modelName : connModel(p === "oc" ? "or" : p);
const ADDABLE = ["an", "or", "oa", "oc"];
const nameOf = (p) => `${OB[p].agent} · ${OB[p].prov}`;

// ---------- 要素 ----------
const ob = $("ob"), side = $("side"), flow = $("flow"), body = $("body"), live = $("live");
const cap = $("cap"), plate = $("plate"), charEl = $("char"), spark = $("spark");
const steps = $("steps"), ind = $("step-ind"), ring = $("ring");
const back = $("back"), next = $("next"), agree = $("agree");
const res = $("res"), orb = $("orb"), bubble = $("bubble"), bcap = $("bcap"), deskbg = $("deskbg");
const panes = { agent: $("p-agent"), char: $("p-char"), trust: $("p-trust") };
const ORDER = ["agent", "char", "trust"];
const STEP_IC = { agent: "plug", char: "star", trust: "shield" };

ui.mount();
document.querySelectorAll(".steps .st").forEach((b) => ui.bind(b, { scale: ui.num("--press-chip") }));
document.querySelectorAll(".keyf").forEach((k) => {
  k.addEventListener("focusin", () => ui.fade(k, { "--f": 1 }));
  k.addEventListener("focusout", () => ui.fade(k, { "--f": 0 }));
});

const ch = A.createCharacter($("cv"), { state: "off", pointerTarget: charEl });
const cho = A.createCharacter($("cvo"), { state: "on", pointerTarget: orb });
const wv = ui.wave($("wave"));
const shGo = ui.shine($("go")), shAgree = ui.shine(agree);
shGo.set({ color: "--c-ai", hi: "--c-ai-hi", gl: 1, gp: 8 }); shGo.speed(1.4);
shAgree.set({ color: "--c-ai", hi: "--c-ai-hi", gl: 1, gp: 8 }); shAgree.speed(1.4);

// ---------- 状態 ----------
const form = () => ({ st: "edit", fail: null, chk: [null, null], needKey: false });
const dlRow = () => ({ items: [], got: {}, s: "wait" });
const S = {
  phase: "hello", step: "agent", seen: new Set(["agent"]), again: false,
  name: "Albireo", voice: "soft", look: "gold",
  agents: [], first: form(), add: { open: false, p: "an", ...form() },
  hint: {}, ms: {}, saved: {},
  dl: { stt: dlRow(), op: dlRow() }, dlOn: false,
  mac: { acc: "no", scr: "no", mic: "no" },
  os: "win", gpu: "nvidia",
  run: 0, speech: null, woke: false, preview: false,
  settings: null,
};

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
    const done = i < ORDER.indexOf(S.step) || (k === "agent" && S.agents.length && S.step !== "agent");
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
// 先へ進めるのは、つながった組が 1 つ以上あるとき（最初の Fireworks でなくてよい。所見 1）
const fwOn = () => S.agents.includes("fw") && S.first.st === "done";
const fwStopped = () => S.agents.includes("fw") && S.first.st === "stopped";
const connected = () => fwOn() || S.agents.some((p) => p !== "fw");
function setDis(b, dis) { b.setAttribute("aria-disabled", String(dis)); }
function renderFoot() {
  back.hidden = S.again || S.step === "agent";
  const onTrust = S.step === "trust" && !S.again;
  next.hidden = onTrust; agree.hidden = !onTrust;
  next.querySelector(".nl").dataset.i18n = S.again ? "ob.go" : "ob.next"; A.i18n.apply(next);
  setDis(next, nextDisabled({ step: S.step, connected: connected(), name: S.name }));
}

// ---------- キーの欄（入力・確かめ中・失敗・完了） ----------
function renderForm(root, F, p) {
  const inp = root.querySelector("input"), go = root.querySelector(".go"), keyf = root.querySelector(".keyf");
  const checks = root.querySelector(".checks"), err = root.querySelector(".err");
  root.querySelector(".kl").textContent = f("ob.key.label", { prov: OB[p].prov });
  const mk = root.querySelector(".lnk"); mk.href = OB[p].url;
  inp.placeholder = t("ob.key.ph"); inp.setAttribute("aria-label", f("ob.key.label", { prov: OB[p].prov }));
  const busy = F.st === "verifying";
  const empty = root.querySelector(".key-msg");
  if (empty) empty.hidden = !showKeyHint({ needKey: F.needKey, busy, hasValue: !!inp.value.trim(), connected: connected() });
  // 足すときに同じ接続先のキーが保存済みなら、それを使うのが既定（欄は 1 行）。「別のキーを入れる」で入力に替える
  const tail = F === S.add ? savedTail(p) : "", saved = usesSaved(F, p);
  const sv = root.querySelector(".savedf"), alt = root.querySelector(".alt");
  if (sv) {
    sv.hidden = !saved; keyf.hidden = saved; mk.hidden = saved;
    if (saved && sv.dataset.tail !== tail) { sv.dataset.tail = tail; sv.innerHTML = savedKey(tail); }
    alt.hidden = !tail || busy; alt.querySelector(".al").textContent = t(saved ? "pt.key.other" : "pt.key.saved");
  }
  inp.readOnly = busy;
  go.querySelector(".gl").textContent = t(F.st === "failed" ? "pt.key.retry" : "pt.key.test");
  setDis(go, busy || (!saved && !inp.value.trim()));
  checks.hidden = !(busy || F.st === "failed");
  checks.querySelectorAll("li").forEach((li, i) => {
    const s = F.chk[i] || "wait"; li.dataset.s = s;
    const want = { ok: "check", run: "spin", bad: "alert", wait: "spin" }[s];
    const ci = li.querySelector(".ci");
    if (ci.dataset.s !== s) {
      ci.dataset.s = s; ci.innerHTML = ui.icon(want, "sm");
      ci.__spin?.stop(); ci.__spin = null;
      if (s === "run" && !ui.reduce) ci.__spin = ui.animate(ci.firstElementChild, { rotate: 360 }, { duration: ui.sec("--dur-orbit") / 3, repeat: Infinity, ease: "linear" });
    }
  });
  const failed = F.st === "failed";
  err.hidden = !failed;
  keyf.toggleAttribute("data-bad", failed && (F.fail === "key"));
  if (failed) err.querySelector(".et").textContent = F.fail === "model" ? f("ob.err.model", { model: modelOf(p) }) : F.fail === "net" ? f("ob.err.net", { prov: OB[p].prov }) : F.fail === "gone" ? t("ob.err.gone") : t("ob.err.key");
}
const savedTail = (p) => S.saved[OB[p].secret] || "";
const usesSaved = (F, p) => F === S.add && !!savedTail(p) && !F.own;
// 状態の行は設定と同じ部品（✓ つながっています 0.38 秒 · ••••••••Q7k2）
function statusLine(el, p) { el.innerHTML = stl({ st: "ok", ms: S.ms[p], tail: S.hint[p] }); }

// ---------- エージェントの節 ----------
const agentsEl = $("agents"), addrow = $("addrow"), addp = $("addp"), route = $("route");
const provSeg = ui.segmented($("provseg"), (v) => { S.add.p = v; S.add.own = false; S.add.st = "edit"; S.add.fail = null; S.add.chk = [null, null]; $("key1").value = ""; renderAdd(); });
function renderAgents() {
  const { label, modelName, note } = fw();
  $("ag0").querySelector(".nm").textContent = label;
  $("ag0").querySelector(".md").textContent = modelName;
  $("ag0-route").textContent = note;
  $("ag0-route").hidden = !note;
  $("agent-h").textContent = t(S.again ? "ob.again.h" : "ob.agent.h");
  const ok = fwOn(), stopped = fwStopped();
  $("ag0-st").hidden = !(ok || stopped || (S.again && S.first.st !== "done"));
  if (ok) statusLine($("ag0-st"), "fw");
  // キーは正しいがアカウントが止まっている：キーは保存済み。理由と直し方の 1 行を出し、戻れば自動で使う
  else if (stopped) $("ag0-st").innerHTML = `<span class="st-stl">${stat("danger", t("ob.stop"))}${S.hint.fw ? `<span class="sep" aria-hidden="true">·</span>${mask(S.hint.fw)}` : ""}</span><p class="ag-why">${esc(t("ob.stop." + (S.first.issue || "billing")))}</p>`;
  else if (S.again) $("ag0-st").innerHTML = `<span class="st-stl">${stat("danger", t("ob.err.gone"))}</span>`;
  $("rekey").hidden = !(ok || stopped) || S.again;
  $("kf0").hidden = ok || stopped;
  renderForm($("kf0"), S.first, "fw");
  // 足したエージェントの行
  agentsEl.querySelectorAll(".ag[data-p]").forEach((r) => { if (!S.agents.includes(r.dataset.p)) r.remove(); });
  S.agents.filter((p) => p !== "fw").forEach((p) => {
    let r = agentsEl.querySelector(`.ag[data-p="${p}"]`);
    if (!r) {
      r = html(`<div class="ag" data-p="${p}"><span class="st-mk" aria-hidden="true">${OB[p].mk}</span><span class="tx"><span class="nm"></span><span class="md"></span></span>
        <span class="act"><button class="ui-btn" type="button" data-size="sm" data-icon="close" data-tip></button></span><div class="ag-st"></div></div>`);
      agentsEl.append(r);
      r.querySelector(".act button").addEventListener("click", () => removeAgent(p));
      ui.mount(r);
      ui.show(r, { y: ui.num("--sz-rise") });
    }
    r.querySelector(".nm").textContent = nameOf(p); r.querySelector(".md").textContent = modelOf(p);
    r.querySelector(".act button").setAttribute("aria-label", f("ob.key.remove", { name: nameOf(p) }));
    statusLine(r.querySelector(".ag-st"), p);
  });
  const left = ADDABLE.filter((p) => !S.agents.includes(p));
  // 「エージェントを足す」は最初から出す（Fireworks の鍵の有無や試した結果で変えない）
  addrow.hidden = !addRowVisible({ addOpen: S.add.open, leftCount: left.length });
  renderAdd();
  renderRoute();
  renderFoot();
}
function renderAdd() {
  addp.hidden = !S.add.open;
  if (!S.add.open) return;
  $("provseg").querySelectorAll("button").forEach((b) => {
    const used = S.agents.includes(b.dataset.v);
    b.disabled = used; b.setAttribute("aria-disabled", String(used));
  });
  const p = S.add.p;
  $("pv-mk").textContent = OB[p].mk; $("pv-nm").textContent = nameOf(p); $("pv-md").textContent = modelOf(p);
  renderForm($("kf1"), S.add, p);
}
function openAdd(instant = false, want) {
  const left = ADDABLE.filter((x) => !S.agents.includes(x));
  if (!left.length) return;
  S.add = { open: true, p: left.includes(want) ? want : left[0], ...form() }; $("key1").value = "";
  addrow.hidden = true;
  renderAdd(); provSeg.pick(S.add.p, true);
  if (!instant) { ui.show(addp, { y: ui.num("--sz-rise") }); ui.sfx("tick"); requestAnimationFrame(() => $("key1").focus({ preventScroll: true })); }
  renderAgents();
}
function closeAdd() { S.add.open = false; $("key1").value = ""; ui.hide(addp).then(renderAgents); addrow.hidden = false; }
function removeAgent(p) {
  const r = agentsEl.querySelector(`.ag[data-p="${p}"]`);
  S.agents = S.agents.filter((x) => x !== p);
  live.textContent = f("ob.removed", { name: nameOf(p) });
  ui.sfx("close");
  saveAgents(); saveProgress();
  (r ? ui.hide(r) : Promise.resolve()).then(renderAgents);
}

// 振り分け：段ごとに左から試す。軽い・ふつうは速い Fireworks を先に、重いは足したものを先に。PC 操作は固定
// 止まっている Fireworks も段に残す（使えない間は飛ばし、アカウントが戻れば自動で使う）
function order(tier) {
  const o = S.agents.filter((p) => p !== "fw");
  if (!S.agents.includes("fw")) return o;
  return tier === "heavy" ? [...o, "fw"] : ["fw", ...o];
}
// 先頭の印（.first）は最初に使える組に付ける。止まっている組は「停止中」の印付き
function chips(list) {
  const off = (p) => p === "fw" && fwStopped();
  const first = list.find((p) => !off(p));
  return list.map((p) => off(p)
    ? `<span class="chip off">${OB[p].short}<span class="cs">${esc(t("ob.stop"))}</span></span>`
    : `<span class="chip${p === first ? " first" : ""}">${OB[p].short}</span>`).join(`<span class="to">${ui.icon("chev-r", "sm")}</span>`);
}
let routeKey = "";
function renderRoute(stagger = false) {
  const show = S.agents.length >= 2 && !S.again;
  const key = S.agents.join(",") + S.first.st + A.i18n.lang + fw().modelName;
  if (!show) { route.hidden = true; routeKey = ""; return; }
  const was = route.hidden; route.hidden = false;
  if (key === routeKey) return; routeKey = key;
  const tiers = $("tiers");
  tiers.innerHTML = ["light", "normal", "heavy"].map((k) => `<div class="tier"><dt>${t("pt.tier." + k)}</dt><dd>${chips(order(k))}</dd></div>`).join("")
    + `<div class="tier pc"><dt>${t("pt.tier.pc")}<span class="ic" tabindex="0" data-tip data-icon="lock" data-icon-size="sm" aria-label="${t("pt.tier.pc.lock")}"></span></dt><dd><span class="chip${fwStopped() ? " off" : ""}">${esc(fw().provider)}${fwStopped() ? `<span class="cs">${esc(t("ob.stop"))}</span>` : ""}</span><span class="mdl">${esc(fw().modelName)}</span></dd></div>`;
  ui.mount(tiers);
  if (stagger || was) {
    const rows = [...tiers.children];
    ui.animate(rows, ui.reduce ? { opacity: [0, 1] } : { opacity: [0, 1], y: [ui.num("--sz-rise"), 0] }, { ...ui.spring("pop"), delay: ui.stagger(ui.sec("--dur-stagger") * 2) });
  }
}

/** エージェントの一覧と振り分けの順を設定に書く。2 回目（again）は足したものを消さない */
async function saveAgents() {
  if (SHOT || !S.settings) return;
  const have = S.settings.agents || [];
  const ids = new Set(S.agents.map((p) => PRO[p]().id));
  const known = new Set(Object.values(PRO).map((mk) => mk().id));
  // オンボーディングで扱わない組（設定の画面で足したもの）はそのまま残す
  const others = have.filter((a) => !known.has(a.id));
  const keep = S.again ? have.filter((a) => known.has(a.id) && !ids.has(a.id)) : [];
  const agents = [...S.agents.map((p) => have.find((a) => a.id === PRO[p]().id) || PRO[p]()), ...keep, ...others];
  const idOf = (p) => PRO[p]().id;
  const tiers = { light: order("light").map(idOf), normal: order("normal").map(idOf), heavy: order("heavy").map(idOf) };
  try { S.settings = await api.invoke("settings:set", S.again ? { agents } : { agents, routing: { ...S.settings.routing, tiers } }); } catch { /* 保存できなくても手順は進める */ }
}

/** 途中のページを設定に覚える（起動し直しても続きから。画面写し・2 回目は書かない） */
function saveProgress() {
  if (SHOT || S.again || !S.settings) return;
  const onboarding = progressFromState(S);
  S.settings = { ...S.settings, onboarding };
  api.invoke("settings:set", { onboarding }).catch(() => {});
}

// ---------- キーを確かめる（キー → モデルの応答の 2 段） ----------
async function verify(which) {
  const F = which === 0 ? S.first : S.add, p = which === 0 ? "fw" : S.add.p;
  const root = which === 0 ? $("kf0") : $("kf1"), inp = root.querySelector("input");
  // 保存済みのキーを使うときは値を送らない（main が保存先から読む）。モデルの応答（2 段目）は同じく確かめる
  const saved = usesSaved(F, p), value = saved ? undefined : inp.value.trim();
  if ((!saved && !value) || F.st === "verifying") return;
  const id = ++S.run, alive = () => id === S.run;
  F.st = "verifying"; F.fail = null; F.chk = ["run", null]; F.needKey = false;
  const rr = () => (which === 0 ? renderAgents() : renderAdd(), renderFoot());
  rr(); live.textContent = t("pt.testing");
  if (which === 0 && S.woke === false) ch.setState("thinking");
  const name = OB[p].secret;
  // Fireworks のアカウントが止まっている（402・403・412）：キーは正しいので保存し、組を「停止中」で残す。
  // キーそのものが違うとき（401 など）は今までどおり保存しない
  const stoppedOr = async (r, chk) => {
    const issue = fireworksIssue(name, Number(r.detail?.match(/HTTP (\d+)$/)?.[1]));
    if (!issue || r.error === "key") return failed(F, r.error || "net", chk, root, rr);
    try { if (!saved) await api.invoke("secrets:set", { name, value }); } catch { return failed(F, "net", chk, root, rr); }
    if (!alive()) return;
    const tail = saved ? savedTail(p) : value.length >= 8 ? value.slice(-4) : "";
    S.saved[name] = tail; S.hint[p] = tail; inp.value = "";
    F.st = "stopped"; F.issue = issue; F.chk = [null, null];
    if (!S.agents.includes("fw")) S.agents.unshift("fw");
    saveAgents(); saveProgress(); rr();
    if (!S.woke) ch.setState("off");
    ui.sfx("off");
    live.textContent = t("ob.stop." + issue);
  };
  const r1 = await api.invoke("secrets:test", { name, value }).catch(() => ({ ok: false, error: "net" }));
  if (!alive()) return;
  if (!r1.ok) return stoppedOr(r1, ["bad", null]);
  F.chk = ["ok", "run"]; rr();
  let ms = r1.ms;
  if (OB[p].test) {
    const r2 = await api.invoke("secrets:test", { name, value, model: OB[p].test }).catch(() => ({ ok: false, error: "net" }));
    if (!alive()) return;
    if (!r2.ok) return stoppedOr(r2, r2.error === "key" ? ["bad", null] : ["ok", "bad"]);
    ms = r2.ms;
  }
  F.chk = ["ok", "ok"]; rr();
  try {
    if (!saved) await api.invoke("secrets:set", { name, value });
    // 確かめたモデルを、初期表示時の古い候補で上書きしない。
    if (p === "fw") S.settings = await api.invoke("settings:get");
  } catch {
    return failed(F, "net", ["ok", "bad"], root, rr);
  }
  const tail = saved ? savedTail(p) : value.length >= 8 ? value.slice(-4) : "";
  S.saved[name] = tail;
  // 同じキーを使う行（Claude Code · OpenRouter と OpenCode · OpenRouter など）の末尾 4 文字もそろえる
  S.agents.forEach((q) => { if (OB[q].secret === name) S.hint[q] = tail; });
  S.hint[p] = tail;
  S.ms[p] = ms;
  inp.value = "";   // 値を画面に残さない
  await wait("--dur-ob-check", .5); if (!alive()) return;
  F.st = "done";
  if (which === 0) await onFirst(); else onAdded(p);
}
function failed(F, kind, chk, root, rr) {
  F.st = "failed"; F.fail = kind; F.chk = chk; rr();
  if (!S.woke) ch.setState("off");
  ui.sfx("off");
  const k = root.querySelector(".keyf"), a = ui.num("--sz-shake");
  if (!ui.reduce) ui.animate(k, { x: [0, -a, a, -a * .6, a * .6, 0] }, { duration: ui.sec("--dur-slow") });
  live.textContent = root.querySelector(".et").textContent;
}
async function onFirst() {
  if (!S.agents.includes("fw")) S.agents.unshift("fw");
  saveAgents(); saveProgress();
  renderAgents();
  const r = $("ag0");
  ui.bulge(r, 1.01);
  if (!S.woke) {
    S.woke = true; ch.setState("on"); ui.sfx("on"); ui.bulge(charEl, 1.06);
    await say(S.again ? t("ob.say.back") : f("ob.say.wake", { name: S.name }));
  } else { ch.setState("on"); ui.sfx("done"); }
}
function onAdded(p) {
  const second = S.agents.length === 1;
  S.agents.push(p); S.add.open = false;
  saveAgents(); saveProgress();
  live.textContent = f("ob.added", { name: nameOf(p) });
  ui.hide(addp); ui.sfx("done");
  renderAgents(); renderRoute(true);
  // どの組でも、最初につながった瞬間にキャラが目を覚ます（Fireworks が止まっていても）
  if (!S.woke) {
    S.woke = true; ch.setState("on"); ui.sfx("on"); ui.bulge(charEl, 1.06);
    say(f("ob.say.wake", { name: S.name }));
  } else if (second) say(t("ob.say.route"));
}
async function pasteInto(inp) {
  try { const v = (await navigator.clipboard.readText()).trim(); if (v) inp.value = v; } catch { /* 読めなければ欄に焦点だけ */ }
}
[0, 1].forEach((w) => {
  const root = w === 0 ? $("kf0") : $("kf1"), inp = root.querySelector("input"), F = () => (w === 0 ? S.first : S.add);
  inp.addEventListener("input", () => { const x = F(); if (x.st !== "verifying") { x.st = inp.value ? "typing" : "edit"; x.fail = null; x.needKey = false; } w === 0 ? renderAgents() : renderAdd(); });
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); verify(w); } });
  root.querySelector(".go").addEventListener("click", (e) => { if (e.currentTarget.getAttribute("aria-disabled") !== "true") verify(w); });
  root.querySelector(".paste").addEventListener("click", async () => {
    const x = F(); if (x.st === "verifying") return;
    await pasteInto(inp);
    if (inp.value) { x.st = "typing"; x.fail = null; x.needKey = false; ui.sfx("tick"); }
    w === 0 ? renderAgents() : renderAdd(); inp.focus({ preventScroll: true });
  });
});
$("rekey").addEventListener("click", () => { S.first = form(); $("key0").value = ""; renderAgents(); $("key0").focus({ preventScroll: true }); });
addrow.addEventListener("click", () => openAdd());
$("addx").addEventListener("click", closeAdd);
$("kf1").querySelector(".alt").addEventListener("click", () => {
  S.add.own = !S.add.own; S.add.st = "edit"; S.add.fail = null; S.add.chk = [null, null]; $("key1").value = "";
  ui.sfx("tick"); renderAdd();
  (S.add.own ? $("key1") : $("kf1").querySelector(".go")).focus({ preventScroll: true });
});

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
  if (to === "agent") requestAnimationFrame(() => provSeg.pick(S.add.p, true));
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
    if (S.step === "agent" && S.first.st !== "verifying") {
      S.first.needKey = true; renderAgents();
      ui.bulge($("kf0").querySelector(".key-msg"), 1.04); $("key0").focus();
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
  requestAnimationFrame(() => $("key0").focus({ preventScroll: true }));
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
  S.agents = []; S.first = { ...form(), st: "edit" };
  $("key0").value = "";
  renderPhase(true); go("agent", { instant: true });
  renderChar(); renderAgents();
  ch.setState("off");
  requestAnimationFrame(() => $("key0").focus({ preventScroll: true }));
}

// ---------- 画面写しの状態（?state=。保存しない） ----------
function connectFirst() { S.agents = ["fw"]; S.first.st = "done"; S.woke = true; S.hint.fw = "Q7k2"; S.ms.fw = 380; ch.setState("on"); }
function preset(v) {
  const [main, sub = "default"] = v.split("-");
  if (main === "again") { enterAgain(); sayNow(t("ob.say.again")); return; }
  S.phase = "flow"; renderPhase(true);
  if (main === "done") { connectFirst(); S.seen = new Set(ORDER); go("trust", { instant: true }); renderChar(); finish(true); return; }
  if (main === "agent") {
    if (sub === "failed") { $("key0").value = "fw_" + "x".repeat(28) + "Q7k2"; S.first.st = "failed"; S.first.fail = P.get("fail") || "key"; S.first.chk = S.first.fail === "model" ? ["ok", "bad"] : ["bad", null]; }
    // stopped：Fireworks のアカウントが止まっている（fail=billing|payment|plan）。with=or で足した後
    if (sub === "stopped") {
      S.agents = ["fw"]; S.first.st = "stopped"; S.first.issue = P.get("fail") || "billing"; S.hint.fw = "Q7k2";
      const w = P.get("with");
      if (OB[w]) { S.agents.push(w); S.hint[w] = "9dLe"; S.ms[w] = 540; S.woke = true; ch.setState("on"); sayNow(f("ob.say.wake", { name: S.name })); }
    }
    if (["done", "more", "routed"].includes(sub)) { connectFirst(); sayNow(f("ob.say.wake", { name: S.name })); }
    if (sub === "routed") { S.agents = ["fw", "an"]; S.hint.an = "m4Xa"; S.ms.an = 610; sayNow(t("ob.say.route")); }
    go("agent", { instant: true }); renderChar(); renderAgents();
    const w = P.get("with");
    if (sub === "more" && OB[w]) { S.agents.push(w); S.hint[w] = "9dLe"; S.ms[w] = 540; S.saved[OB[w].secret] = "9dLe"; }
    if (sub === "more") openAdd(true, P.get("p"));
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
  S.agents = prog.agents.slice();
  S.seen = new Set(prog.seen);
  if (prog.first === "done" || prog.first === "stopped") {
    S.first.st = prog.first;
    if (prog.first === "stopped" && prog.issue) S.first.issue = prog.issue;
  }
  if (prog.name !== undefined) S.name = prog.name;
  if (prog.voice) S.voice = prog.voice;
  if (prog.look) S.look = prog.look;
  for (const p of S.agents) {
    const tail = S.saved[OB[p].secret];
    if (tail) S.hint[p] = tail;
  }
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
  const [settings, env, perms, st, route] = await Promise.all([
    api.invoke("settings:get").catch(() => null),
    api.invoke("settings:env").catch(() => ({ platform: api.platform, gpu: true })),
    api.invoke("settings:macPerms").catch(() => ({ acc: false, scr: false, mic: false })),
    api.invoke("onboarding:state").catch(() => ({ again: false })),
    SHOT ? null : api.invoke("agent:fireworks"),
    loadDownloads(),
    SHOT ? [] : api.invoke("secrets:list").then((l) => { S.saved = Object.fromEntries(l.map((x) => [x.name, x.hint])); }).catch(() => {}),
  ]);
  S.settings = settings;
  claudeInstalled = route?.claudeInstalled ?? true;
  applyLook(settings);
  S.os = env.platform === "darwin" ? "mac" : "win";
  S.gpu = env.gpu ? "nvidia" : "none";
  S.mac = { acc: perms.acc ? "ok" : "no", scr: perms.scr ? "ok" : "no", mic: perms.mic ? "ok" : "no" };
  const want = P.get("state") || (st.again ? "again" : "hello");
  if (want === "hello") {
    // 前回の途中（あいさつを過ぎたページ）が残っていれば、そこから続ける
    const prog = sanitizeProgress(settings?.onboarding);
    if (prog) { resume(prog); return; }
    renderAgents(); renderChar();
    renderPhase(true); intro();
    return;
  }
  renderAgents(); renderChar();
  preset(want);
}
renderPhase(true);
boot();
