import { loadFast, saveFast, verifyFast } from "../fast.js";
// 設定の画面（S-05）。持ち主：単位 F。モックの最終版（mockups/agents-v2/ 12/17 11:47 承認）の動きを写し、中身を本物の IPC に替えた。
// 開き方は案 A：角の星 → パネル → 設定のボタン（A が win:open('settings') を呼ぶ）。この窓はパネルの左に置く（src/main/settings/windows.ts）。
// 最初の画面は 5 つの節：通話・接続先・操作の権限・秘密情報・キャラ（名前。既定 Albireo）。
// - 接続先は、登録したエージェントが使っているものだけを並べる（Fireworks を特別扱いしない。PC 操作の節は持たない）。
//   接続先は API キー（Anthropic・OpenRouter・Fireworks・OpenAI）・CLI のログイン（Claude・Antigravity・Devin・Copilot・Grok）・カスタム（独自の URL）。
// - 振り分けは 4 つのタブ（軽い仕事・ふつうの仕事・重い仕事・PC 操作）。どれも同じ候補の一覧（並べ替え・足す・外す）。PC 操作に足せるのは画像を読めるものだけ。
// - エージェントは Claude Code・Codex・OpenCode・Antigravity・Devin・Copilot CLI・Grok。CLI が入っていない PC では選択肢に「入っていない」と出し、入れ方を案内する。
// - 各社のアイコンは foundation/setup/brand.js。状態の行・伏せたキー・色の丸・言葉（pt.*）はオンボーディングと共通。
// - ?state=… は画面写しの状態（見本のデータ。保存しない）。
// 秒・px は書かない（tokens.css・tokens.settings.css から読む。tools/lint-ui.py）。
import { previewVoice, testSpeaker } from "../voice/preview";
import { createEnroll } from "../foundation/setup/voice-enroll.js";
import { RELEASES, cmpVer, pick, releaseOf, between, merge } from "./releases.js";
import { LOGIN_ONLY, AGENT_CONNS, AGENT_API, viaConn, canConn } from "../foundation/setup/parts.js";
import { addIcons, PROV, CONNS, AGENT_NAME, AGENT_IDS, AGENT_KIND, AGENT_ICON, PA, CUSTOM, isCustomConn, connName as connNameOf, connIcon, entryName, sameEntry, idOf, profileOf, entryOf, modelText, hostOf, stat, mask, mark, agentMark, cliState, cliWord, cliLine, cliBtn, keyLine, useBar, looks, wireLooks, spin, verifyCli, verifyKey, verifySaved, stoppedText, testAgent, cachedModels, loadModels, startLogin, cancelLogin, prefs, wirePrefs, applyLanguage, brandIcon, platformKey, fmt as f, esc } from "../foundation/setup/parts.js";

const A = window.Albireo, ui = A.ui, I = A.i18n, api = window.albireo;
const t = (k) => I.t(k);
const osKey = (k) => platformKey(k, S.os === "mac");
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
const TIERS = ["light", "normal", "heavy"];   // 仕事ごとに分けたときの段
const TABS = [...TIERS, "pc"];                // PC 操作も同じ形の並び
const VOICES = ["soft", "calm", "crisp"];
const LOGIN = "login:";
const rand4 = () => { const b = new Uint8Array(2); crypto.getRandomValues(b); return [...b].map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase(); };
const newCustomRef = () => { let c; do { c = `CUSTOM_${rand4()}_API_KEY`; } while (S.custom[c]); return c; };

let S, base = null;   // base：最後に読んだ・書いた設定（節ごとに重ねて書く）
const blankConn = () => ({ st: "unset", ms: null, accountIssue: null });
function blank() {
  return {
    view: "root", nav: 0, speech: null,
    os: "win", gpu: true, sttGpu: true,
    call: { mic: "", spk: "", speed: "mid", barge: true, stt: "cohere" },
    devs: { mic: [], spk: [] },
    // conns：Pleiad Agent の接続先ごとのキーの状態（キーの末尾は持たない）。custom：カスタムの接続先（鍵の名前 → 名前・URL）
    // cli：CLI のエージェントの状態（agent:cli。届くまでは null）。pending：ログイン・状態の確認を待っているエージェント
    conns: {}, custom: {}, cli: null, pending: {},
    usage: null, skipAt: 85,   // usage：キーの週の使用率（%）。B から届くまでは出さない
    // list：分けないときの並び。split：仕事ごとに分ける。tiers：段ごとの並び（初めて分けるまでは null。OFF に戻しても持っておく）
    list: [], split: false, tiers: null, tier: "normal",
    edit: null,   // 開いている編集の欄（足すときも同じ欄）
    dk: null,     // OpenRouter のキーの欄（{ key, busy, err }。閉じているときは null）
    // レスポンスを速くする。on：ON・OFF（既定 OFF）。way：local（この PC で動かす）・or（OpenRouter で動かす）・null（まだ選んでいない）
    // mem：この PC のメモリで動かせるか。dl：ダウンロードの状態（none・run・verify・stop・space・ok）と受け取った大きさ・足りない空き容量
    fast: { on: false, way: null, mem: true, dl: { st: "none", got: 0, need: 0 } },
    perm: { ax: true, screen: true, mic: true, mouse: true },
    secrets: [], logins: [],
    secForm: null, delArm: null, secEdit: null,
    voice: { registered: false }, veArm: false,   // voice：覚えた自分の声の有無（voice:profile）。veArm：「消す」を 1 回押した
    prof: { name: "Albireo", voice: "soft", persona: "polite", note: "", size: "m", look: "gold", reduceMotion: false },
  };
}
// 画面写しの見本（モック agent-settings の例のデータと同じ値）
const DEMO_CUSTOM = "CUSTOM_AB12_API_KEY";
const DEMO_MODELS = {
  cc: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
  cx: ["gpt-5.5-codex", "gpt-5.5", "gpt-5.5-mini"],
  cp: ["claude-sonnet-5.5", "gpt-6.2-sol", "claude-haiku-4.5"],
  "pa|fw": ["accounts/fireworks/models/glm-5p3", "accounts/fireworks/models/kimi-k3", "accounts/fireworks/models/qwen3p8-max"],
  "pa|or": ["anthropic/claude-sonnet-5-5", "openai/gpt-5.5", "moonshotai/kimi-k3", "z-ai/glm-5p3"],
  "pa|oa": ["gpt-5.5", "gpt-5.5-mini"],
  "pa|an": ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
};
function fixture() {
  const s = blank();
  const you = "you@example.com";
  s.cli = {
    "claude-code": { installed: true, login: { loggedIn: true, account: you }, installUrl: "https://code.claude.com/docs/en/setup" },
    codex: { installed: true, login: { loggedIn: true, account: you }, installUrl: "https://developers.openai.com/codex/cli/" },
    opencode: { installed: true, login: { loggedIn: false }, installUrl: "https://opencode.ai/docs/" },
    antigravity: { installed: true, login: { loggedIn: true, account: null }, installUrl: "https://antigravity.google/docs/cli/install/" },
    devin: { installed: false, installUrl: "https://docs.devin.ai/cli" },
    copilot: { installed: true, login: { loggedIn: true, account: you }, installUrl: "https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli" },
    grok: { installed: true, login: { loggedIn: false }, installUrl: "https://x.ai/cli" },
  };
  s.custom = { [DEMO_CUSTOM]: { name: "社内の API", url: "https://llm.example.com/v1" } };
  s.conns = { fw: { st: "ok", ms: 610, accountIssue: null }, [DEMO_CUSTOM]: { st: "ok", ms: 720, accountIssue: null } };
  s.call = { mic: "builtin", spk: "builtin", speed: "mid", barge: true, stt: "cohere" };
  s.devs = { mic: ["builtin", "headset", "usb"].map((v) => ({ v, key: "st.mic." + v })), spk: ["builtin", "headset"].map((v) => ({ v, key: "st.spk." + v })) };
  s.usage = { FIREWORKS_API_KEY: 18, [DEMO_CUSTOM]: 0 };
  s.list = [{ a: "cc", m: "claude-opus-5-5" }, { a: PA, c: "fw", m: "" }];
  s.perm = { ax: true, screen: false, mic: false, mouse: true };
  s.secrets = [{ n: "BOOKING_API_KEY" }, { n: "MAIL_TOKEN" }];
  s.logins = [{ site: "rooms.example.com", user: "user@example.com" }];
  s.voice = { registered: true, at: new Date(2026, 11, 12).getTime() };
  return s;
}
S = blank();
// アップデートの状態（update:state。画面写しでは見本）。upChecking は「確認」を押して返事を待っている間
let up = null, upChecking = false;
const nm = () => S.prof.name.trim() || "Albireo";

// ---------- 並びの見え方 ----------
const connName = (c) => connNameOf(c, S.custom);
const cliOf = (a) => (S.cli ? S.cli[AGENT_KIND[a]] : undefined);
const cliSt = (a) => cliState(cliOf(a), S.pending[a] || "");
const keyState = (c) => (S.conns[c] ??= blankConn());
const shown = (k) => k.accountIssue ? { st: "stopped", issue: k.accountIssue } : k;
const keyShown = (c) => shown(keyState(c));
/** 使える行か（ログイン中・キーがつながっている）。CLI の状態が届く前は使える扱い（並びの札がちらつかないように） */
// CLI の接続先の行は、ログインは要らない（キーがつながっていて、CLI が入っていれば使える）
const usable = (e) => viaConn(e) ? keyState(e.c).st === "ok" && !keyState(e.c).accountIssue && (e.a === PA || cliSt(e.a) !== "missing") : ["on", "checking"].includes(cliSt(e.a));
const secretOf = (e) => PROV[e.c]?.secret || e.c;
// 使用率はキーごと（同じキーの行は同じ値。上限に当たると、そのキーの行がまとめて飛ぶ）
const usageOf = (e) => (viaConn(e) && keyState(e.c).st === "ok" ? S.usage?.[secretOf(e)] ?? null : null);
const nameOf = (e) => entryName(e, S.custom);
const cur = () => (S.split ? S.tiers[S.tier] : S.list);
const allLists = () => (S.split ? TABS.map((k) => S.tiers[k]) : [S.list]);
const uniq = (xs) => xs.filter((x, i) => xs.findIndex((y) => sameEntry(x, y)) === i);
const clone = (x) => JSON.parse(JSON.stringify(x));
// 行ごとの札：2 つ以上並んでいるときだけ。使えるうち使用率がしきい値以上 → 飛ばす、残りのいちばん上 → 使う
function tagsOf(list) {
  if (list.length < 2) return list.map(() => "");
  let used = false;
  return list.map((e) => {
    if (!usable(e)) return "";
    const u = usageOf(e);
    if ((u != null && u >= S.skipAt) || (viaConn(e) && S.currentUsage?.[secretOf(e)] >= S.skipAt)) return "skip";
    if (!used) { used = true; return "use"; }
    return "";
  });
}

// ---------- 保存（節ごとに重ねる。画面写しでは書かない） ----------
let saveT = 0, pending = {}, saving = null;
async function writePending() {
  const p = pending; pending = {};
  try { base = await api.invoke("settings:set", p); }
  catch { pending = { ...p, ...pending }; }   // 待っている間の新しい変更を優先して残す
}
/** 溜めた変更を書く。失敗したら溜め直し、次の変更か窓を閉じるときにもう一度書く（変更を失わない） */
async function flushSave() {
  if (saving) { await saving; return flushSave(); }
  if (!Object.keys(pending).length) return;
  saving = writePending();
  try { await saving; } finally { saving = null; }
}
function save(patch) {
  if (SHOT || !base) return;
  Object.assign(base, patch); Object.assign(pending, patch);
  clearTimeout(saveT);
  saveT = setTimeout(() => { void flushSave(); }, ui.sec("--dur-fast") * 1000);
}
const saveCall = (part) => {
  Object.assign(S.call, part);
  const call = { ...base?.call, ...callOut() };
  delete call.notes;
  save({ call });
};
function callOut() {
  const c = S.call;
  return { speed: c.speed, barge: c.barge, stt: c.stt === "cohere" ? "cohere-gpu" : "cohere-nano", micId: c.mic || undefined, speakerId: c.spk || undefined };
}
const saveChar = () => save({ character: { ...base?.character, ...S.prof, name: nm() } });
// 並び（分けないときの 1 つ・段ごと）から、設定に書く AgentProfile と routing を作る。同じ組は同じ id
function saveAgents() {
  if (!base) return;
  const lists = [S.list, ...(S.tiers ? TABS.map((k) => S.tiers[k]) : [])];
  const agents = [];
  for (const e of lists.flat()) { const p = profileOf(e, S.custom); if (!agents.some((x) => x.id === p.id)) agents.push(p); }
  const ids = (l) => l.map(idOf);
  const routing = { ...base.routing, skipAt: S.skipAt, split: S.split, list: ids(S.list) };
  if (S.tiers) Object.assign(routing, { tiers: Object.fromEntries(TIERS.map((k) => [k, ids(S.tiers[k])])), pc: ids(S.tiers.pc) });
  save({ agents, routing });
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
    <span class="tx"><span class="lb"><span>${esc(lb)}</span>${tag ? `<span class="st-tag">${esc(tag)}</span>` : ""}</span>${sub ? `<span class="sub">${esc(sub)}</span>` : ""}</span><span class="ck"><span class="ckin">${ic("check")}</span></span></button>`;
const sec = (cap, body, attrs = "") => `<section class="st-sec" ${attrs}>${cap ? `<h3 class="st-cap">${esc(cap)}</h3>` : ""}${body}</section>`;
const group = (body, attrs = "") => `<div class="st-group" ${attrs}>${body}</div>`;
const sep = '<span class="sep" aria-hidden="true">·</span>';
const addRow = (label, act) => `<button class="st-add" type="button" data-act="${act}" data-press data-press-scale="--press-row">${ic("plus", "sm")}<span>${esc(label)}</span></button>`;
// ---------- 最初の画面（5 つの節） ----------
// エージェントの行の要約：1 つなら名前、2 つ以上は「名前 ほか n」、分けているときは「エージェント n」。使えるものが無ければ黄色の 1 文
function agentsSum() {
  if (!S.split) {
    const list = S.list, ok = list.filter(usable);
    if (!list.length) return ["warn", t("st.sum.conn.none")];
    if (!ok.length) {
      const e = list[0];
      if (viaConn(e) && (e.a === PA || cliSt(e.a) !== "missing")) {
        const k = keyState(e.c);
        if (k.accountIssue) return ["danger", stoppedText(k.accountIssue, connName(e.c))];
        return k.st === "unset" ? ["warn", f("st.sum.conn.unset", { name: connName(e.c) })] : ["danger", f("st.sum.conn.failed", { name: connName(e.c) })];
      }
      if (cliSt(e.a) === "missing") return ["warn", f(osKey("st.err.notInstalled"), { agent: AGENT_NAME[e.a] })];
      return ["warn", f("st.sum.conn.login", { name: AGENT_NAME[e.a] })];
    }
    return dkSum() || ["", list.length > 1 ? f("st.sum.more", { name: nameOf(ok[0]), n: list.length - 1 }) : nameOf(ok[0])];
  }
  const all = uniq(TABS.flatMap((k) => S.tiers[k]));
  if (TABS.some((k) => !S.tiers[k].some(usable))) return ["warn", f("st.sum.char.bad", { n: all.filter((e) => !usable(e)).length })];
  return dkSum() || ["", f("st.sum.n", { n: all.length })];
}
// レスポンスを速くする：エージェントが使えるときだけ、ON にしたのに使えない困りごとを要約に出す。
// OFF のままは出さない（任意の設定）。ただし仕事を分けているときは、すべて軽い仕事に回るので出す
function dkSum() {
  const F = S.fast;
  if (F.on && F.way === "or") {
    const k = decisionKey;
    if (k.accountIssue) return ["danger", t("st.sum.fast.stopped")];
    if (k.st === "failed") return ["danger", t("st.sum.fast.failed")];
    if (k.st === "unset") return ["warn", t("st.sum.fast.unset")];
  }
  if (F.on && F.way === "local" && ["stop", "checksum"].includes(F.dl.st)) return ["warn", t("st.sum.fast.stop")];
  if (F.on && F.way === "local" && F.dl.st === "space") return ["warn", t("st.sum.fast.space")];
  if (F.on && F.way === "local" && F.dl.st === "memory") return ["warn", t(osKey("st.fast.mem"))];
  if (S.split && ["off", "bad"].includes(fastState())) return ["warn", t("st.sum.fast.split")];
  return null;
}
function sums() {
  const permMiss = S.os === "mac" && (!S.perm.ax ? "ax" : !S.perm.screen ? "screen" : !S.perm.mic ? "mic" : null);
  return {
    call: ["", `${devLabel("mic", S.call.mic)} · ${t(S.call.stt === "cohere" ? "st.stt.cohere" : "st.stt.nano")}`],
    agents: agentsSum(),
    perm: permMiss ? ["warn", t("st.sum.perm." + permMiss)] : ["", t("st.sum.perm")],
    secret: ["", f("st.sum.secret", { k: S.secrets.length, l: S.logins.length })],
    char: ["", t("st.voice." + S.prof.voice + ".s")],
  };
}
const devLabel = (kind, v) => {
  const d = S.devs[kind].find((x) => x.v === v);
  return d ? (d.key ? t(d.key) : d.label) : t("st.dev.def");
};
const ROWS = [["call", "phone", "set.call"], ["agents", "plug", "st.agents"], ["perm", "shield", "set.perm"], ["secret", "key", "set.secret"], ["char", "star", null]];
const titleOf = (v) => (v === "root" ? t("btn.settings") : v === "char" ? nm() : v === "update" ? t("update.title") : t(ROWS.find((r) => r[0] === v)[2]));
function vRoot() {
  const sm = sums();
  return group(ROWS.map(([v, icon, key]) => {
    const [s, text] = sm[v];
    return `<button class="b-setrow st-row" type="button" data-go="${v}" data-press data-press-scale="--press-row" data-stagger>
      ${ic(icon)}<span class="tx"><span class="lb">${esc(key ? t(key) : nm())}</span><span class="sub"${s ? ` data-s="${s}"` : ""}>${s ? ic("alert", "sm") : ""}<span>${esc(text)}</span></span></span>${ic("chev-r", "sm")}</button>`;
  }).join("")) + group(upNav(), "data-uprow");
}

// ---------- アップデート（最初の画面のいちばん下の 1 行と、そこから開くアップデートの画面） ----------
// 状態は本体の update:state（1 つ）。最新・確認中・ダウンロード中・準備できた・作業のあとで再起動・再起動中・失敗・
// ダウンロードのページ（署名のない Mac）を、同じ言葉と操作 1 つで表す。最初の画面の行とアップデートの画面のいちばん上で同じ。
// 画面写しの見本の版は同梱の releases/ から：新しい版は同梱のいちばん新しい版、今の版はその 1 つ前（?cur= で替える。何版も飛ばした形）。
// ?notes=failed は新しい版の変わることを読めなかった形・?notes=wait は読んでいる途中、after の ?from= は更新する前の版
function fixtureUp(kind) {
  const top = RELEASES[0]?.version ?? "0.1.0", prev = RELEASES[1]?.version ?? "0.0.0";
  const cur = ui.params.get("cur") || prev, nt = ui.params.get("notes");
  const base = { phase: "none", current: top, version: null, percent: null, error: null, enabled: true, mode: "auto", waiting: false, restarting: false, updated: null, lastFrom: null };
  const NEW = { current: cur, version: top, ...(nt === "wait" ? {} : { notes: nt === "failed" ? null : between(cur, top) }) };
  if (kind === "downloading") return { ...base, ...NEW, phase: "downloading", percent: 42 };
  if (kind === "ready") return { ...base, ...NEW, phase: "ready", percent: 100 };
  if (kind === "waiting") return { ...base, ...NEW, phase: "ready", percent: 100, waiting: true };
  if (kind === "restarting") return { ...base, ...NEW, phase: "ready", percent: 100, restarting: true };
  if (kind === "after") return { ...base, lastFrom: ui.params.get("from") || prev };
  if (kind === "error") return { ...base, phase: "error", error: "update.error.download" };
  if (kind === "page") return { ...base, ...NEW, phase: "available", mode: "page" };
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
/** 状態の言葉と右の操作（ボタン・進み具合・回る印）。更新した後は次の更新まで「0.1.20 にアップデートしました」 */
function upParts() {
  const s = up, kind = upRowKind();
  const ver = s ? (s.updated ?? s.current) : "", NEW = s?.version ?? "";
  let sub = "", tail = "", danger = false;
  switch (kind) {
    case "current": sub = s?.lastFrom ? f("update.done", { version: ver }) : f("update.latest", { version: ver }); tail = `<button class="tbtn" type="button" data-press data-press-scale="--press-chip" data-act="check">${esc(t("update.check"))}</button>`; break;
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
  return { kind, sub, tail, danger };
}
/** 最初の画面の行。行ぜんぶが「アップデートの画面を開く」ボタン（ほかの 5 行と同じ部品で、› も同じ位置）。
 *  右のボタンは行の上に重ねた別のボタン（ボタンの中にボタンを入れない）。進み具合と回る印の上は押しても行が開く */
function upNav() {
  const { kind, sub, tail, danger } = upParts();
  return `<div class="up-nav" data-up="${kind}"><button class="b-setrow st-row" type="button" data-go="update" data-press data-press-scale="--press-row">${ic("u-up")}<span class="tx"><span class="lb">${esc(t("update.title"))}</span><span class="sub"${danger ? ' data-s="danger"' : ""}>${danger ? ic("u-alert", "sm") : ""}<span>${esc(sub)}</span></span></span>${ic("chev-r", "sm")}</button><span class="tail">${tail}</span></div>`;
}
/** アップデートの画面のいちばん上。見出しが「アップデート」なので、行の名前の所に状態の言葉を出す。押しても進まない（右の操作だけ） */
function upHead() {
  const { kind, sub, tail, danger } = upParts();
  return `<div class="b-setrow st-row up-row" data-up="${kind}" data-notes="${notesKey()}">${ic(danger ? "u-alert" : "u-up")}<span class="tx"><span class="lb"${danger ? ' data-s="danger"' : ""}>${esc(sub)}</span></span><span class="tail">${tail}</span></div>`;
}
/** 新しい版の変わることを読んだか（wait：読んでいる途中・fail：読めなかった・ok：読めた。新しい版が無ければ none） */
const notesKey = () => (!upPending() ? "none" : up.notes === undefined ? "wait" : up.notes === null ? "fail" : "ok");
function spinUp(scope) {
  qa('use[href="#i-u-spin"]', scope).forEach((u) => {
    const svg = u.closest("svg");
    if (!svg || svg.__upSpin) return;
    svg.__upSpin = true; svg.classList.add("spin");
    if (!ui.reduce) ui.animate(svg, { rotate: 360 }, { duration: ui.sec("--dur-up-spin"), ease: "linear", repeat: Infinity });
  });
}
/** 画面を描き直さずに、アップデートの行だけ今の状態に合わせる（進み具合は文字と輪だけ直す）。
 *  アップデートの画面は、変わることの中身が状態で入れ替わるので描き直す（同じ状態のままのダウンロードの進み具合だけは描き直さない） */
function refreshUp() {
  if (S.view === "update") {
    const c0 = q("[data-uprow] [data-up]", viewEl("update")), kind = upRowKind();
    if (!c0 || c0.dataset.up !== kind || c0.dataset.notes !== notesKey() || kind !== "downloading") { render("update"); return; }
  }
  const el = viewEl(S.view === "update" ? "update" : "root"), g = el && q("[data-uprow]", el);
  if (!g) return;
  const kind = upRowKind(), cur = q("[data-up]", g);
  if (cur && cur.dataset.up === kind) {
    if (kind === "downloading") {
      const p = Math.max(0, Math.min(100, Math.round(up?.percent ?? 0)));
      const pc = q("[data-pct]", cur), rg = q("[data-ring]", cur);
      if (pc) pc.textContent = `${p}%`;
      if (rg) { rg.innerHTML = ringSVG(p); rg.setAttribute("aria-valuenow", String(p)); }
    }
    return;
  }
  g.innerHTML = upNav();
  ui.mount(g);
  spinUp(g);
  qa("[data-go]", g).forEach((b) => b.addEventListener("click", () => go(b.dataset.go)));
}

// ---------- アップデートの画面（最初の画面のアップデートの行から開く） ----------
// 1 つのまとまりに：今の状態（行と同じ言葉・同じ操作）→ その版で変わること。下に「これまでのバージョン」。
// 変わることは、新しい版があればその版の分（「0.1.20 で変わること」）、更新した後は次の更新までその分（「0.1.20 で変わったこと」）、
// ほか（最新・確認中・失敗）は今の版の分。何版も飛ばしたときは、版ごとの題の行を並べる（押すと開く。過去の版と同じ行）。
// 「更新の前に」だけはどの版のものも上にまとめて開いて出す。
// 版の中身は releases/<版>.json（同梱。releases.js）と、新しい版の分は update:state の notes（本体が Release の添付から作る。読めなければ null）
const PAGE = 10;
let ntOpen = new Set(), ntShown = PAGE;
const L = () => I.lang;
const upPending = () => !!(up && up.version && (up.phase === "available" || up.phase === "downloading" || up.phase === "ready"));
function dateText(d) {
  if (!d) return "";
  const dt = new Date(`${d}T00:00:00`), same = dt.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(L() === "en" ? "en-US" : "ja-JP", { ...(same ? {} : { year: "numeric" }), month: L() === "en" ? "short" : "long", day: "numeric" }).format(dt);
}
const moreBtn = (what, label) => `<button class="st-add nt-more" type="button" data-more="${what}" data-press data-press-scale="--press-row">${ic("chev-d", "sm")}<span>${esc(label)}</span></button>`;
/** 種類ごとの見出しと項目 */
function kindsHTML(secs) {
  return secs.map((s) => `<div class="nt-kind"><h4 class="nt-cap">${esc(t("st.notes.kind." + s.kind))}</h4><ul class="nt-list">${s.items.map((i) => `<li>${esc(pick(i, L()))}</li>`).join("")}</ul></div>`).join("");
}
/** 変わること／変わったことの中身。lead は「0.1.20 で変わること」などの 1 行。
 *  1 版：題と種類ごとの項目を全部。何版も：「更新の前に」（どの版のものも上にまとめる）と、版ごとの行（題。押すと開く。過去の版と同じ行） */
function changeBody(list, lead) {
  const head = `<p class="nt-lead">${esc(lead)}</p>`;
  if (list.length > 1) return `<div class="nt-body">${head}${kindsHTML(merge(list).filter((s) => s.kind === "notice"))}</div>` + list.map(pastRow).join("");
  const r = list[0], secs = merge(list);
  const title = r?.title ? `<p class="nt-title">${esc(pick(r.title, L()))}</p>` : "";
  return `<div class="nt-body">${head}${title}${secs.length ? kindsHTML(secs) : `<p class="nt-none">${esc(t("st.notes.internalLong"))}</p>`}</div>`;
}
/** 版の 1 行：版・日付・題。押すと下に中身が開く。内部の改善だけの版は開かない */
function pastRow(r) {
  const d = `<span class="nt-date">${esc(dateText(r.date))}</span>`;
  if (r.visible === false) return `<div class="b-setrow st-row nt-row" data-internal><span class="tx"><span class="lb">${esc(r.version)}${d}</span><span class="sub"><span>${esc(t("st.notes.internal"))}</span></span></span></div>`;
  const open = ntOpen.has(r.version);
  const btn = `<button class="b-setrow st-row nt-row" type="button" data-ver="${esc(r.version)}" aria-expanded="${open}" data-press data-press-scale="--press-row"><span class="tx"><span class="lb">${esc(r.version)}${d}</span><span class="sub"><span>${esc(pick(r.title, L()))}</span></span></span>${ic("chev-d", "sm")}</button>`;
  return open ? btn + `<div class="nt-body nt-in">${kindsHTML(merge([r]))}</div>` : btn;
}
/** 1 版なら「0.1.20 で変わること」、何版もなら「0.1.16 〜 0.1.20 で変わること（5 バージョン）」 */
function leadOf(list, one, many) {
  if (list.length > 1) return f(many, { first: list[list.length - 1].version, last: list[0].version, count: list.length });
  return f(one, { version: list[0]?.version ?? up?.current ?? "" });
}
function vUpdate() {
  const cur = up?.current ?? "";
  let body = "", shown = [];
  if (upPending()) {
    const lead = (k) => `<div class="nt-body"><p class="nt-lead">${esc(f(k, { version: up.version }))}</p>`;
    if (up.notes === undefined) body = `${lead("st.notes.new")}</div>`;   // 本体が読んでいる途中（すぐ描き直す）
    else if (up.notes === null || !up.notes.length) {
      body = `${lead("st.notes.new")}<p class="nt-none">${esc(t("st.notes.failed"))}</p></div><button class="st-add nt-more" type="button" data-act="web" data-press data-press-scale="--press-row">${ic("external", "sm")}<span>${esc(t("st.notes.openWeb"))}</span></button>`;
    } else body = changeBody(up.notes, leadOf(up.notes, "st.notes.new", "st.notes.newMany"));
  } else if (up?.lastFrom && between(up.lastFrom, cur).length) {
    shown = between(up.lastFrom, cur);
    body = changeBody(shown, leadOf(shown, "st.notes.updated", "st.notes.updatedMany"));
  } else {
    const r = releaseOf(cur);
    if (r) { shown = [r]; body = changeBody([r], f("st.notes.updated", { version: cur })); }
  }
  const past = RELEASES.filter((r) => cmpVer(r.version, cur) <= 0 && !shown.includes(r));
  const rows = past.slice(0, ntShown).map(pastRow).join("") + (past.length > ntShown ? moreBtn("past", t("st.notes.more")) : "");
  return group(upHead() + body, "data-uprow") + (past.length ? sec(t("st.notes.past"), group(rows), "data-past") : "");
}
function wireNotes(el) {
  qa("[data-ver]", el).forEach((b) => b.addEventListener("click", () => {
    const v = b.dataset.ver;
    if (ntOpen.has(v)) ntOpen.delete(v); else ntOpen.add(v);
    ui.sfx("tick");
    rerender("update", `[data-ver="${v}"]`);
  }));
  qa("[data-more]", el).forEach((b) => b.addEventListener("click", () => {
    ntShown += PAGE;
    ui.sfx("tick");
    rerender("update");
  }));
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
  } else if (act === "web") {
    // GitHub の Release のページ（新しい版があればその版の、無ければ一覧）を既定のブラウザーで開く
    await api.invoke("update:notesPage", undefined).catch(() => {});
  }
}
function onUpdate(s) {
  up = s;
  if (S.view === "root" || S.view === "update") refreshUp();
}

// ---------- 通話 ----------
function vCall() {
  const c = S.call;
  return group(
    item(t("st.mic"), `<span class="ui-meter mic-meter" aria-hidden="true"></span>${selBtn("mic", t("st.mic"), devLabel("mic", c.mic))}`)
    + item(t("st.spk"), `${ibtn("sound", t("st.spk.test"), 'data-act="spk"')}${selBtn("spk", t("st.spk"), devLabel("spk", c.spk))}`))
    + group(
      item(t("st.speed"), seg("speed", [["slow", t("st.speed.slow")], ["mid", t("st.speed.mid")], ["fast", t("st.speed.fast")]], c.speed))
      + item(t("st.barge"), sw("barge", c.barge, t("st.barge")))
      + veRow() + '<div class="st-ve" data-enroll hidden></div>')
    + sec(t("st.stt"), group(
      (S.sttGpu ? choice("stt", "cohere", t("st.stt.cohere"), c.stt, { tag: t("st.tag.default"), sub: S.gpu ? t("st.gpu.name") : t("st.mac.gpu.name") })
        : S.os === "mac" ? "" : choice("stt", "cohere", t("st.stt.cohere"), c.stt, { tag: t("st.tag.default"), sub: t("st.stt.nogpu"), dis: true }))
      + choice("stt", "nano", t("st.stt.nano"), c.stt), 'role="radiogroup"'));
}
// 自分の声を覚え直す（1 行だけ。スイッチは置かない）。覚えている間は、行の下に読む文の欄が開く（foundation/setup/voice-enroll.js）
const enroll = createEnroll({
  deviceId: () => S.call.mic, shot: SHOT, isMac: () => S.os === "mac",
  onUpdate: () => paintVeRow(),
  onEnd: (ok) => { if (ok) say(t("pt.ve.done")); },
});
const veDate = (ms) => new Intl.DateTimeFormat(A.i18n.lang, { month: "short", day: "numeric" }).format(new Date(ms));
function veRow() {
  const v = S.voice, busy = enroll.active();
  const sub = v.registered ? f("st.ve.on", { when: v.at ? veDate(v.at) : "" }) : t("st.ve.off");
  const del = v.registered && !busy ? `<span class="st-del">${S.veArm ? tb(t("st.ve.del"), 'data-act="vedel2"', "danger")
    : ibtn("trash", t("st.ve.del.label"), 'data-act="vedel1"')}</span>` : "";
  const go = busy ? "" : tb(t("pt.ve.start"), 'data-act="ve"', "");
  return `<div data-ve-row>${item(t("st.ve"), go + del, esc(sub))}</div>`;
}
function paintVeRow(focus = "") {
  const el = viewEl("call"), row = el && q("[data-ve-row]", el);
  if (!row) return;
  row.outerHTML = veRow();
  const now = q("[data-ve-row]", el);
  ui.mount(now); wireVe(now);
  if (focus) q(focus, now)?.focus({ preventScroll: true });
}
function wireVe(row) {
  q('[data-act="ve"]', row)?.addEventListener("click", () => { S.veArm = false; ui.sfx("tick"); void enroll.start(); });
  q('[data-act="vedel1"]', row)?.addEventListener("click", () => {
    S.veArm = true; paintVeRow('[data-act="vedel2"]');
    const b = q('[data-act="vedel2"]', viewEl("call"));
    if (!b) return;
    if (!ui.reduce) { ui.animate(b, { opacity: 0, scale: .9 }, { duration: 0 }); ui.move(b, { opacity: 1, scale: 1 }, "pop"); }
    const back = () => { if (S.veArm) { S.veArm = false; paintVeRow('[data-act="vedel1"]'); } };
    b.addEventListener("blur", () => requestAnimationFrame(back));
    b.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); back(); } });
  });
  q('[data-act="vedel2"]', row)?.addEventListener("mousedown", (e) => e.preventDefault());   // 押す前に blur で戻らないように
  q('[data-act="vedel2"]', row)?.addEventListener("click", async () => {
    S.veArm = false;
    if (!SHOT) S.voice = await api.invoke("voice:forget", undefined).catch(() => S.voice);
    void enroll.close();
    paintVeRow('[data-act="ve"]'); say(t("st.ve.removed")); ui.sfx("close");
  });
}
function onVoiceProfile(v) {
  S.voice = v || { registered: false };
  if (S.view === "call" && !S.veArm) paintVeRow();
}

// ---------- エージェント（並び・仕事ごとに分ける・飛ばす使用率）。モック agent-settings の ToBe ----------
const ERR = { key: "st.err.key", model: "st.err.model", net: "st.err.net", login: "st.err.login", notInstalled: "st.err.notInstalled", save: "st.err.save", unreadable: "st.err.unreadable", shape: "pt.err.shape" };
// shape：接続先がそのエージェントの API の形を持っていない（例：Responses API の無い URL を Codex で）
const API_NAME = { cc: "pt.api.name.messages", cx: "pt.api.name.responses" };
const errKey = (code) => (code === "notInstalled" ? osKey(ERR[code]) : ERR[code] || "st.err.net");
const errText = (code, e) => f(errKey(code), { model: modelText(e) || t("pt.model.def"), prov: viaConn(e) ? connName(e.c) : AGENT_NAME[e.a], agent: AGENT_NAME[e.a], api: t(API_NAME[e.a] || "pt.api.name.chat") });
const issueOf = (r) => r.error === "billing" ? String(r.message || "").split(".").pop() : null;
/** 行の 3 行目・欄の中の状態の行。btn は要るときだけのボタン（CLI のエージェント）。CLI の接続先はキーの状態（入っていなければ入れ方） */
function statusLine(e, btn = true) {
  if (e.a !== PA && (!e.c || cliSt(e.a) === "missing")) { const st = cliSt(e.a); return cliLine(st, cliOf(e.a)?.login?.account, btn ? cliBtn(st, e.a) : ""); }
  return keyLine(keyShown(e.c), connName(e.c));
}
const modelShown = (e) => modelText(e) || t("pt.model.def");
function rowHTML(e, i, n, tag) {
  const solo = n <= 1, who = nameOf(e);
  const open = S.edit && !S.edit.add && S.edit.i === i;
  const TAG = { use: ["use", "st.c.use"], skip: ["skip", "st.c.skip"] }[tag];
  const u = usageOf(e);
  const l4 = u == null ? "" : `<span class="l4">${useBar(u, S.skipAt)}<span class="pct${u >= S.skipAt ? " is-over" : ""}">${esc(f("st.c.week", { p: u }))}</span></span>`;
  const grip = solo ? "" : `<button class="st-grip" type="button" data-press aria-label="${esc(f("st.c.grip", { n: i + 1, name: who }))}" data-kbd="st.kbd.reorder" data-tip data-tip-side="left">${ic("grip", "sm")}</button>`;
  return `<li class="st-li" data-i="${i}"><div class="st-cand is-edit${solo ? " is-solo" : ""}${open ? " is-open" : ""}" data-row="${i}">
    ${grip}${agentMark(e.a, tag === "use" ? "is-use" : "")}
    <span class="bd"><span class="l1"><span class="nm">${esc(who)}</span>${TAG ? stat(TAG[0], t(TAG[1])) : ""}</span>
      <span class="l2">${esc(modelShown(e))}</span><span class="l3">${statusLine(e)}</span>${l4}</span>
    ${tb(t("st.c.edit"), `data-act="edit" data-i="${i}" aria-expanded="${open}" aria-label="${esc(f("st.c.editLabel", { name: who }))}"`, "")}</div>${open ? formHTML() : ""}</li>`;
}
function listBody() {
  const list = cur(), tags = tagsOf(list);
  const fits = !S.split ? "" : S.tier === "pc" ? `<span class="st-chip">${esc(t("st.fit.pc"))}</span>` : FITS[S.tier].map((x) => `<span class="st-chip">${esc(t("st.fit." + x))}</span>`).join("");
  return (S.split ? `<div class="st-fits"><span class="k">${esc(t("st.fits"))}</span>${fits}</div>` : "")
    + (list.length > 1 ? `<p class="st-sub">${esc(t("st.c.list"))}</p>` : "")
    + `<ol class="st-cands" data-cands>${list.map((e, i) => rowHTML(e, i, list.length, tags[i])).join("")}</ol>`
    + (S.edit?.add ? formHTML() : addRow(t("st.c.add"), "add"));
}
const tierBar = () => (S.split ? `<div class="st-tierbar" data-tierbar>${seg("tier", TABS.map((k) => [k, t(k === "pc" ? osKey("pt.tier.pc") : "pt.tier." + k)]), S.tier, "st-tiers")}</div>` : "");
const needSkip = () => allLists().some((l) => l.length > 1);
const skipGroup = () => group(item(t("st.skipat"), selBtn("skip", t("st.skipat"), f("st.skipat.v", { p: S.skipAt }))), "data-skipg");
// ---------- レスポンスを速くする。ON・OFF と、やり方 2 つ ----------
// この PC で動かす：判断のモデルをダウンロードして動かす（GPU か CPU かは Albireo が決める。人は選ばない）。
// OpenRouter で動かす：OpenRouter のキー（OPENROUTER_API_KEY）。Pleiad Agent · OpenRouter と同じキー。中のモデルの名前は出さない
const DK = "or";
const decisionKey = blankConn();
let FAST_BYTES = 3e9;   // 画面写し用。起動時に本体の定義を読む
const dkShared = () => allLists().some((l) => l.some((e) => viaConn(e) && e.c === DK));
/** この PC で動かすときの場所：gpu（NVIDIA）・mac（Apple GPU）・cpu */
const fastWhere = () => ({ nvidia: "gpu", metal: "mac", cpu: "cpu" })[S.fast.accelerator] || (S.os === "mac" ? (S.sttGpu ? "mac" : "cpu") : S.gpu ? "gpu" : "cpu");
const WHERE_KEY = { gpu: "st.gpu.name", mac: "st.mac.gpu.name", cpu: "st.fast.cpu" };
const gbs = (n) => (n / 1e9).toFixed(1);
/** 使えるか：ok・busy（ダウンロード中・確かめ中）・bad（止まった・キーが無い・違う）・off（OFF・やり方を選んでいない） */
function fastState() {
  const F = S.fast;
  if (!F.on || !F.way) return "off";
  if (F.way === "local") return !F.mem ? "bad" : F.dl.st === "ok" ? "ok" : ["run", "verify"].includes(F.dl.st) ? "busy" : "bad";
  const k = decisionKey;
  return k.st === "ok" && !k.accountIssue ? "ok" : k.st === "testing" ? "busy" : "bad";
}
const splitNote = () => {
  const s = S.split ? fastState() : "";
  return s === "off" ? stat("warn", t("st.fast.split.off")) : s === "bad" ? stat("warn", t("st.fast.split.bad")) : "";
};
const splitGroup = () => group(item(t("st.split"), sw("split", S.split, t("st.split")), splitNote()), "data-splitg");
function dkRowHTML() {
  const k = decisionKey, open = !!S.dk, unset = k.st === "unset";
  const btn = tb(t(unset ? "st.dk.add" : "st.c.edit"), `data-act="dkedit" aria-expanded="${open}"`, "");
  return `<div class="st-cand is-edit is-solo${open ? " is-open" : ""}" data-dkrow>${mark(DK)}
    <span class="bd"><span class="l1"><span class="nm">${esc(connName(DK))}</span></span><span class="l3">${keyLine(shown(decisionKey), connName(DK))}</span></span>${btn}</div>`;
}
/** この PC で動かす：選ぶ行の 2 行目（大きさと動く場所。メモリが足りないときは選べない） */
const fastLocalSub = () => {
  if (S.fast.accelerator === "cpu") return t(api.platform === "darwin" ? "st.fast.macUnavailable" : "st.fast.cpu");
  return S.fast.mem ? `${f("st.fast.size", { b: (FAST_BYTES / 1e9).toFixed(1) })} · ${t(WHERE_KEY[fastWhere()])}` : t(osKey("st.fast.mem"));
};
/** ダウンロードの行（設定の「アップデート」の行と同じ、割合と輪・確かめ中の回る輪・要るときだけのボタン 1 つ） */
function fastDlRow() {
  const d = S.fast.dl, p = Math.max(0, Math.min(100, Math.round((d.got / FAST_BYTES) * 100)));
  const got = `<span class="dim">${esc(f("st.fast.got", { a: gbs(d.got), b: gbs(FAST_BYTES) }))}</span>`;
  let sub = "", ctl = "";
  if (d.st === "run") {
    sub = `<span class="st-stl">${got}</span>`;
    ctl = `<span class="pct" data-pct>${p}%</span><span class="ring" data-ring role="progressbar" aria-label="${esc(t("st.fast.dl"))}" aria-valuenow="${p}">${ringSVG(p)}</span>`;
  } else if (d.st === "verify") {
    sub = `<span class="st-stl">${stat("busy", t("st.fast.verify"))}</span>`;
    ctl = `<span class="ring">${ic("u-spin")}</span>`;
  } else if (d.st === "stop" || d.st === "checksum") {
    sub = `<span class="st-stl">${stat("danger", t("st.fast.stop"))}${sep}${got}</span>`;
    ctl = tb(t(d.st === "checksum" ? "st.fast.retry" : "st.fast.resume"), 'data-act="fresume"', "");
  } else if (d.st === "space") {
    sub = `<span class="st-stl">${stat("danger", f("st.fast.space", { n: gbs(d.need) }))}</span>`;
    ctl = tb(t("st.fast.retry"), 'data-act="fresume"', "");
  } else if (d.st === "memory") {
    sub = `<span class="st-stl">${stat("danger", t(osKey("st.fast.mem")))}</span>`;
  } else if (d.st === "ok") {
    sub = `<span class="st-stl">${stat("ok", t("st.fast.ready"))}</span>`;
  }
  return `<div class="st-item st-fdl" data-fdl="${d.st}"><span class="tx"><span class="lb">${esc(t("st.fast.dl"))}</span><span class="sub">${sub}</span></span><span class="ctl">${ctl}</span></div>`;
}
function fastBody() {
  const F = S.fast;
  let h = item(t("st.fast"), sw("fast", F.on, t("st.fast")), esc(t("st.fast.sub")));
  if (F.on) {
    h += `<div class="st-fways" role="radiogroup" aria-label="${esc(t("st.fast"))}">`
      + choice("fway", "local", t(osKey("st.fast.local")), F.way, { sub: fastLocalSub(), dis: !F.mem })
      + (F.mem && F.way === "local" ? fastDlRow() : "")
      + choice("fway", "or", t("st.fast.or"), F.way, { sub: dkShared() ? t("st.fast.or.shared") : "" })
      + (F.way === "or" ? `<div class="st-li">${dkRowHTML()}${S.dk ? dkFormHTML() : ""}</div>` : "")
      + `</div>`;
  }
  return h;
}
function dkFormHTML() {
  const d = S.dk, k = decisionKey, saved = k.st !== "unset";
  let h = "";
  if (saved) h += `<div class="st-fld is-stat">${keyLine(shown(decisionKey), connName(DK))}${k.st === "testing" ? "" : tb(t("pt.key.test"), 'data-act="dktest"', "")}</div>`;
  h += `<div class="st-fld mk-wide has-link"><span class="k">${esc(t("st.c.key"))}</span><input class="ui-field mono" type="password" data-dkf value="${esc(d.key)}" aria-label="${esc(f("st.key.field", { name: connName(DK) }))}" placeholder="${esc(t(saved ? "pt.key.keep" : "pt.key.ph"))}" autocomplete="off" spellcheck="false">`
    + `<a class="st-link" href="${esc(PROV[DK].url)}" target="_blank" rel="noopener" data-press data-press-scale="--press-chip">${esc(t("pt.key.make"))}${ic("external", "sm")}</a></div>`;
  if (d.err) h += `<p class="st-err">${stat("danger", d.err === "stopped" ? stoppedText(k.accountIssue, connName(DK)) : errText(d.err, { a: PA, c: DK, m: "" }))}</p>`;
  const off = !d.key.trim() || d.busy;
  return `<form class="st-form" data-dkform autocomplete="off">${h}
    <div class="acts">${tb(t("st.key.cancel"), 'data-act="dkcancel"', "")}${tb(d.busy ? t("pt.testing") : t("st.c.saveVerify"), `data-act="dksave" type="submit"${off ? ' aria-disabled="true"' : ""}`, "pri")}</div></form>`;
}
const fastGroup = () => group(fastBody(), "data-fastg");
function vAgents() {
  return group(`${tierBar()}<div class="st-tierbody" data-tierbody>${listBody()}</div>`, "data-listg")
    + splitGroup()
    + fastGroup()
    + (needSkip() ? skipGroup() : "")
    + group(item(t("st.perm.context"), seg("contextSource", [["claude", t("st.perm.context.claude")], ["codex", t("st.perm.context.codex")]], S.perm.contextSource)));
}

// ---------- 編集の欄（足すときも同じ欄） ----------
const D = () => S.edit.d;
const editIndex = () => (S.edit && !S.edit.add ? S.edit.i : -1);
const dEntry = (d = D()) => (viaConn(d) ? { a: d.a, c: d.c, m: d.m || "" } : { a: d.a, m: d.m || "" });
/** 同じキーを使っているほかの組（欄の「… と同じキーを使います」）。いちばん上の 1 つ */
function keyPeer(d = D()) {
  if (!viaConn(d) || d.c === CUSTOM) return null;
  const from = S.edit && !S.edit.add ? S.edit.from : null;
  return allLists().flat().find((e) => viaConn(e) && e.c === d.c && e.a !== d.a && !(from && sameEntry(e, from))) || null;
}
const isDup = () => D().c !== CUSTOM && cur().some((e, j) => j !== editIndex() && sameEntry(e, dEntry()));
/** 編集している組を使っている段の数（分けているときだけ） */
function usedTiers() {
  if (!S.split || S.edit.add) return 0;
  return TABS.filter((k) => S.tiers[k].some((e) => sameEntry(e, S.edit.from))).length;
}
// pa：キーの接続先で動く組（Pleiad Agent と、接続先を選んだ CLI）。CLI の接続先はログインが要らず、CLI が入っていればよい
function formState() {
  const E = S.edit, d = E.d, pa = viaConn(d), custom = pa && (d.c === CUSTOM || isCustomConn(d.c));
  const typed = !!(d.key || "").trim();
  const k = pa && d.c !== CUSTOM ? keyState(d.c) : null;
  const saved = !!k && k.st !== "unset";
  const keyOk = !pa ? true : custom ? !!(d.url || "").trim() && (typed || saved) : (typed || saved);
  const loginOk = d.a === PA || (pa ? cliSt(d.a) !== "missing" : cliSt(d.a) === "on");
  const changed = E.add || d.a !== E.from.a || (d.c || "") !== (E.from.c || "");
  const info = S.custom[d.c] || {};
  const customChanged = custom && ((d.url || "") !== (info.url || "") || (d.name || "") !== (info.name || ""));
  const verify = E.add ? !(pa && !custom && !typed && k?.st === "ok") : (changed || typed || customChanged);
  const dup = isDup();
  return { pa, custom, typed, saved, verify, dup, off: dup || !keyOk || !loginOk || E.busy };
}
const saveLabel = (st) => (S.edit.busy ? t("pt.testing") : S.edit.add ? t(st.verify ? "st.c.addVerify" : "st.c.addbtn") : t(st.verify ? "st.c.saveVerify" : "st.c.save"));
function formHTML() {
  const d = D(), st = formState(), add = S.edit.add;
  let h = `<div class="st-fld"><span class="k">${esc(t("st.c.agent"))}</span>${selBtn("aa", t("st.c.agent"), AGENT_NAME[d.a])}</div>`;
  // 接続先：Pleiad Agent はキーの接続先だけ。CLI は「ログイン（既定）」か、API の形が合う接続先。ログインだけの CLI は選べない（理由を 1 行）
  const only = LOGIN_ONLY[d.a];
  const connV = !st.pa ? t("pt.conn.login") : d.c === CUSTOM ? t("pt.conn.custom") : connName(d.c);
  h += `<div class="st-fld"><span class="k">${esc(t("st.c.conn"))}</span>${selBtn("ac", t("st.c.conn"), connV, !!only)}</div>`;
  if (only) h += `<p class="st-sub" data-only>${esc(t(only))}</p>`;
  if (!st.pa) {
    h += `<div class="st-fld is-stat">${statusLine(dEntry(), false)}${cliBtn(cliSt(d.a), d.a)}</div>`;
  } else {
    const k = d.c === CUSTOM ? blankConn() : keyState(d.c);
    if (d.a !== PA && cliSt(d.a) === "missing") h += `<div class="st-fld is-stat">${statusLine(dEntry(), false)}${cliBtn("missing", d.a)}</div>`;
    if (st.saved) h += `<div class="st-fld is-stat">${keyLine(keyShown(d.c), connName(d.c))}${k.st === "testing" ? "" : tb(t("pt.key.test"), 'data-act="test"', "")}</div>`;
    const keyPh = esc(t(st.saved ? "pt.key.keep" : "pt.key.ph"));
    if (st.custom) {
      h += `<div class="st-fld mk-wide"><span class="k">${esc(t("st.c.name"))}</span><input class="ui-field" type="text" data-af="name" value="${esc(d.name)}" placeholder="${esc(t("st.c.namePh"))}" autocomplete="off" spellcheck="false"></div>
        <div class="st-fld mk-wide"><span class="k">${esc(t("st.c.url"))}</span><input class="ui-field mono" type="url" data-af="url" value="${esc(d.url)}" placeholder="${esc(t("st.c.urlPh"))}" autocomplete="off" spellcheck="false"></div>
        <div class="st-fld mk-wide"><span class="k">${esc(t("st.c.key"))}</span><input class="ui-field mono" type="password" data-af="key" value="${esc(d.key)}" placeholder="${keyPh}" autocomplete="off" spellcheck="false"></div>`;
    } else {
      h += `<div class="st-fld mk-wide has-link"><span class="k">${esc(t("st.c.key"))}</span><input class="ui-field mono" type="password" data-af="key" value="${esc(d.key)}" aria-label="${esc(f("st.key.field", { name: connName(d.c) }))}" placeholder="${keyPh}" autocomplete="off" spellcheck="false">`
        + `<a class="st-link" href="${esc(PROV[d.c].url)}" target="_blank" rel="noopener" data-press data-press-scale="--press-chip">${esc(t("pt.key.make"))}${ic("external", "sm")}</a></div>`;
      const peer = keyPeer();
      if (peer) h += `<p class="st-sub" data-peer>${esc(f("pt.ep.shared", { name: nameOf(peer) }))}</p>`;
      if (d.c === DK && S.fast.on && S.fast.way === "or") h += `<p class="st-sub">${esc(t("st.c.alsoDk"))}</p>`;
    }
  }
  h += `<div class="st-fld"><span class="k">${esc(t("st.c.model"))}</span>${selBtn("am", t("st.c.model"), modelShown(dEntry()))}</div>`;
  if (d.a === "cc" && st.pa) h += `<p class="st-sub">${esc(t("pt.ep.roles"))}</p>`;
  const nt = usedTiers();
  if (nt >= 2) h += `<p class="st-sub" data-usedin>${esc(f("st.c.usedIn", { n: nt }))}</p>`;
  if (S.edit.err) h += `<p class="st-err">${stat("danger", S.edit.err === "stopped" ? stoppedText(keyState(d.c).accountIssue, connName(d.c)) : errText(S.edit.err, dEntry()))}</p>`;
  else if (st.dup) h += `<p class="st-err">${stat("warn", t(S.split ? "st.c.dup" : "st.c.dupList"))}</p>`;
  const rm = add ? "" : tb(t("st.c.rm"), `data-act="rm"${cur().length <= 1 ? ' aria-disabled="true"' : ""}`, "danger");
  return `<form class="st-form" data-aform autocomplete="off">${h}
    <div class="acts">${rm}${tb(t("st.key.cancel"), 'data-act="cancel"', "")}${tb(saveLabel(st), `data-act="save" type="submit"${st.off ? ' aria-disabled="true"' : ""}`, "pri")}</div></form>`;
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
/** 「最後の入力」の日付（AI が fill_secret で入れた日。承認済み 2026-12-17 の 03-login） */
const lastUse = (ms) => f("st.sec.lastUse", { when: new Intl.DateTimeFormat(A.i18n.lang, { month: "short", day: "numeric" }).format(new Date(ms)) });
function secRow(kind, i) {
  if (kind === "login" && S.secEdit === i) return secEditForm(i);
  const r = kind === "key" ? S.secrets[i] : S.logins[i];
  const name = kind === "key" ? r.n : r.site;
  const armed = S.delArm === kind + i;
  const sub = kind === "key" ? mask() : `<span>${esc(r.user)}</span><span class="mask" aria-hidden="true">••••••••</span>`;
  const used = kind === "login" && r.usedAt ? `<span class="sub">${esc(lastUse(r.usedAt))}</span>` : "";
  const edit = kind === "login" ? tb(t("st.sec.edit"), `data-act="sedit" data-i="${i}" aria-label="${esc(f("st.sec.edit.label", { name }))}"`, "") : "";
  return `<div class="st-item st-secrow" data-row="${kind}${i}"><span class="tx"><span class="lb${kind === "key" ? " mono" : ""}">${esc(name)}</span><span class="sub">${sub}</span>${used}</span>
    <span class="ctl">${edit}<span class="st-del">${armed ? tb(t("st.sec.del"), `data-act="del2" data-k="${kind}" data-i="${i}"`, "danger")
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
/** ログインの［編集］：ユーザー名とパスワード。パスワードは空で開き、入れたときだけ差し替える（Pleiad の secrets.edit） */
function secEditForm(i) {
  const r = S.logins[i];
  return `<form class="st-form" data-sedit="${i}" autocomplete="off"><span class="lb">${esc(r.site)}</span>
    <input class="ui-field" type="text" data-f="user" aria-label="${esc(t("st.sec.user"))}" placeholder="${esc(t("st.sec.user"))}" value="${esc(r.user)}" spellcheck="false">
    <input class="ui-field" type="password" data-f="pass" aria-label="${esc(t("st.sec.pass"))}" placeholder="${esc(t("st.sec.replace"))}" spellcheck="false" autocomplete="new-password">
    <div class="acts">${tb(t("st.key.cancel"), 'data-act="secancel"', "")}${tb(t("st.sec.save"), `data-act="sesave" type="submit"${r.user ? "" : ' aria-disabled="true"'}`, "pri")}</div></form>`;
}
function vSecret() {
  return sec(t("st.sec.keys"), group(S.secrets.map((_, i) => secRow("key", i)).join("") + (S.secForm === "key" ? secForm("key") : addRow(t("st.sec.addkey"), "sopen-key")), 'data-sg="key"'))
    + sec(t("st.sec.logins"), group(S.logins.map((_, i) => secRow("login", i)).join("") + (S.secForm === "login" ? secForm("login") : addRow(t("st.sec.addlogin"), "sopen-login")), 'data-sg="login"'));
}

// ---------- キャラ：名前・声・性格・見た目（エージェントはエージェントの画面へ移した） ----------
function vChar() {
  const p = S.prof;
  return sec(t("st.name"), group(`<div class="st-name"><span class="prev"><canvas data-prev></canvas></span><input class="ui-field" type="text" data-name value="${esc(p.name)}" aria-label="${esc(t("st.name"))}" placeholder="Albireo" spellcheck="false"></div>`))
    + sec(t("st.voice"), group(VOICES.map((v) => choice("voice", v, t("st.voice." + v), p.voice)).join(""), 'role="radiogroup"')
      + `<div class="st-play">${tb(t(S.speech ? "pt.voice.stop" : "pt.voice.play"), 'data-act="vplay"', "")}</div>`)
    + sec(t("st.persona"), group(`<div class="st-persona">${seg("persona", [["polite", t("st.persona.polite")], ["casual", t("st.persona.casual")], ["short", t("st.persona.short")]], p.persona)}<textarea class="ui-field st-area" data-note aria-label="${esc(t("st.persona"))}" placeholder="${esc(t("st.persona.ph"))}">${esc(p.note)}</textarea></div>`))
    + sec(t("pt.look"), group(item(t("st.look.color"), looks(p.look, { label: t("st.look.color") }))
      + item(t("st.size"), seg("size", [["s", t("st.size.s")], ["m", t("st.size.m")], ["l", t("st.size.l")]], p.size))
      + item(t("st.reduce"), sw("reduce", p.reduceMotion, t("st.reduce")), esc(t("st.reduce.sub")))));
}
const VIEWS = { root: vRoot, call: vCall, agents: vAgents, perm: vPerm, secret: vSecret, char: vChar, update: vUpdate };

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
  if (v === "root" || v === "update") spinUp(el);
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
  if (SHOT && new URLSearchParams(location.search).has("fixed")) return;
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
  if (v === "root" || v === "update") qa("[data-uprow]", el).forEach((g) => g.addEventListener("click", (e) => {
    const b = e.target?.closest?.("[data-act]");
    if (b && g.contains(b)) upAct(b.dataset.act);
  }));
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
  qa('[data-sw]:not([data-sw="fast"])', el).forEach((s) => ui.switchEl(s, (on) => {
    if (s.dataset.sw === "barge") saveCall({ barge: on });
    if (s.dataset.sw === "split") setSplit(on);
    if (s.dataset.sw === "mouse") { S.perm.mouse = on; save({ permissions: { ...base?.permissions, borrowMouse: on } }); }
    if (s.dataset.sw === "reduce") { S.prof.reduceMotion = on; saveChar(); prevCh?.setReduce?.(on); }
  }));
  if (v === "call") {
    startMeter(q(".mic-meter", el));
    wireVe(q("[data-ve-row]", el));
    enroll.mount(q("[data-enroll]", el));
    q('[data-act="spk"]', el)?.addEventListener("click", (e) => { void testSpeaker(S.call.spk); ui.bulge(e.currentTarget); });
  }
  if (v === "agents") wireAgents(el);
  if (v === "perm") qa('[data-act="grant"]', el).forEach((b) => b.addEventListener("click", () => grant(b.dataset.k)));
  if (v === "secret") wireSecret(el);
  if (v === "char") wireChar(el);
  if (v === "update") wireNotes(el);
}
function pickChoice(b) {
  if (b.getAttribute("aria-disabled") === "true" || b.getAttribute("aria-checked") === "true") return;
  const g = b.dataset.ch, v = b.dataset.v;
  if (g === "fway") { pickWay(v); return; }
  qa(`.st-choice[data-ch="${g}"]`, b.parentElement).forEach((x) => {
    const on = x === b; x.setAttribute("aria-checked", String(on)); x.tabIndex = on ? 0 : -1;
  });
  const ck = q(".ckin", b);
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
  if (name === "contextSource") { S.perm.contextSource = v; save({ contextSource: v }); }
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
/** 選ぶ欄のエージェントの 1 語（ログイン中・未ログイン …。Pleiad Agent は接続先のキーの状態） */
function agentWord(a) {
  if (a !== PA) return cliWord(cliSt(a));
  const c = S.edit?.d.a === PA && S.edit.d.c !== CUSTOM ? S.edit.d.c : "fw";
  return t(keyState(c).st === "unset" ? "pt.conn.unset.sub" : "pt.conn.ok.sub");
}
const modelKeyOf = (e) => (viaConn(e) ? `${e.a}|${e.c}` : e.a);
/** モデルの一覧（読んでいなければ読みに行き、届いたら開いている一覧を描き直す）。接続先の一覧は /v1/models（どのエージェントでも同じ） */
function modelList(e) {
  if (SHOT) return DEMO_MODELS[modelKeyOf(e)] ?? (viaConn(e) ? DEMO_MODELS[`pa|${e.c}`] : null) ?? null;
  if (viaConn(e) && e.c === CUSTOM) return null;
  const got = cachedModels(e);
  if (got !== undefined && !(D().key || "").trim()) return got;
  const k = modelKeyOf(e), value = (D().key || "").trim() || undefined;
  loadModels(e, S.custom, value).then((list) => {
    if (M && M.d.model === k) { M.d = selDef("am"); fillMenu(); place(); }
    void list;
  });
  return got === undefined ? "loading" : got;
}
function selDef(id) {
  const devOpts = (kind) => [{ v: "", label: t("st.dev.def") }, ...S.devs[kind].map((d) => ({ v: d.v, label: d.key ? t(d.key) : d.label }))];
  if (id === "mic") return { cur: S.call.mic, opts: devOpts("mic"), pick: (v) => { saveCall({ mic: v }); if (S.view === "call") startMeter(q(".mic-meter", viewEl("call"))); } };
  if (id === "spk") return { cur: S.call.spk, opts: devOpts("spk"), pick: (v) => saveCall({ spk: v }) };
  if (id === "skip") return { cur: S.skipAt, opts: [80, 85, 90, 95].map((v) => ({ v, label: f("st.skipat.v", { p: v }) })), pick: (v) => { S.skipAt = v; saveAgents(); rerenderList(); } };
  const d = S.edit ? D() : null;
  if (!d) return null;
  // エージェントを替えたとき、選んでいた接続先がそのエージェントでも使えれば残す（使えなければログイン。Pleiad Agent は Fireworks）
  if (id === "aa") return { cur: d.a, opts: AGENT_IDS.map((a) => ({ v: a, label: AGENT_NAME[a], icon: AGENT_ICON[a], sub: agentWord(a) })), pick: (v) => {
    if (v === d.a) return;
    const keep = d.c && (d.c === CUSTOM || isCustomConn(d.c) ? canConn(v) : AGENT_CONNS[v]?.includes(d.c));
    d.a = v; d.m = ""; d.key = "";
    if (!keep) Object.assign(d, { c: v === PA ? "fw" : "", name: "", url: "" });
    S.edit.err = null; refreshForm('form [data-sel="aa"]');
  } };
  if (id === "ac") {
    const customs = Object.keys(S.custom);
    const opts = [...(AGENT_CONNS[d.a] || []), ...customs].map((c) => ({ v: c, label: connName(c), icon: connIcon(c), sub: t(keyState(c).st === "unset" ? "pt.conn.unset.sub" : "pt.conn.ok.sub") }))
      .concat({ v: CUSTOM, label: t("pt.conn.custom"), icon: "custom", sub: t(AGENT_API[d.a] || "pt.cu.openai") });
    // CLI は先頭に「ログイン（既定）」（2 行目は今のログインの状態）
    if (d.a !== PA) opts.unshift({ v: "", label: t("pt.conn.login"), icon: AGENT_ICON[d.a], sub: cliWord(cliSt(d.a)) });
    return { cur: d.c || "", opts, pick: (v) => {
      if (v === (d.c || "")) return;
      const info = S.custom[v] || {};
      Object.assign(d, { c: v, m: "", key: "", name: info.name || "", url: info.url || "" });
      S.edit.err = null; refreshForm('form [data-sel="ac"]');
    } };
  }
  if (id === "am") {
    const e = dEntry(), list = modelList(e);
    const items = Array.isArray(list) ? list.map((m) => ({ v: m, label: modelText({ ...e, m }) || m, mono: true })) : [];
    return { cur: d.m || "", search: true, model: modelKeyOf(e), list, opts: [{ v: "", label: t("pt.model.def") }, ...items], pick: (v) => {
      d.m = v; refreshForm('form [data-sel="am"]');
    } };
  }
  return null;
}
function optHTML(o, i, curV) {
  const sel = o.v === curV, dis = o.dis ? ' aria-disabled="true"' : "";
  if (o.icon) return `<div class="st-opt has-mk" role="option" id="stOpt${i}" data-i="${i}" aria-selected="${sel}"${dis}><span class="opt-mk">${brandIcon(o.icon)}</span><span class="tx"><span>${esc(o.label)}</span>${o.sub ? `<span class="sub">${esc(o.sub)}</span>` : ""}</span><span class="opt-ck">${ic("check", "sm")}</span></div>`;
  return `<div class="st-opt${o.link ? " is-link" : ""}" role="option" id="stOpt${i}" data-i="${i}" aria-selected="${sel}"${dis}>${ic(o.link ? "chev-r" : "check", "sm")}<span class="tx"><span${o.mono ? ' class="mono"' : ""}>${esc(o.label)}</span>${o.sub ? `<span class="sub">${esc(o.sub)}</span>` : ""}</span></div>`;
}
// モデルの一覧：検索の語で絞る。一覧のどれにも当たらなければ、打った ID をそのまま 1 行にする（Enter で使う。Pleiad と同じ）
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
      inp.addEventListener("input", () => { M.q = inp.value; M.hl = 0; fillMenu(); });
      inp.addEventListener("keydown", (e) => menuKey(e, M.b));
    }
    const note = M.d.list === "loading" ? `<p class="st-mnote">${stat("busy", t("pt.testing"))}</p>` : M.d.list ? "" : `<p class="st-mnote">${esc(t("pt.m.noList"))}</p>`;
    q(".st-mopts", menu).innerHTML = items + note;
  } else menu.innerHTML = items;
  ui.mount(menu);
  qa('[data-s="busy"] .ico', menu).forEach(spin);
  hlOpt(Math.min(M.hl, Math.max(0, opts.length - 1)));
}
// 一覧の置き場所。下に収まらなければ、窓を一覧の下端まで伸ばして（上限は main の fitSheet）下に出す。伸ばしても収まらず上に収まるなら上
let menuGrow = 0;
function place() {
  if (!M) return;
  const b = M.b, r = b.getBoundingClientRect(), gap = ui.num("--sp-1"), pad = ui.num("--sp-2");
  const w = menu.offsetWidth, h = menu.offsetHeight;
  const need = Math.ceil(r.bottom + gap + h + pad + sheet.offsetTop);
  const up = need > Math.max(innerHeight, ui.num("--sz-set-maxh")) && r.top - gap - h > pad;
  menu.classList.toggle("is-up", up);
  menu.style.left = Math.max(pad, Math.min(innerWidth - w - pad, r.right - w)) + "px"; // design-ignore: 一覧の置き場所（計算した座標）
  menu.style.top = (up ? r.top - gap - h : r.bottom + gap) + "px"; // design-ignore: 一覧の置き場所（計算した座標）
  if (!up && need > innerHeight && need !== menuGrow) { menuGrow = need; fitHold = need; fitLater(); }
  return up;
}
function toggleMenu(b) { if (M && M.b === b) closeMenu(); else openMenu(b); }
function openMenu(b) {
  closeMenu(true);
  const d = selDef(b.dataset.sel); if (!d) return;
  M = { b, d, q: "", hl: Math.max(0, d.opts.findIndex((o) => o.v === d.cur)) };
  menu.innerHTML = "";
  menu.hidden = false;
  fillMenu();
  const up = place(), gap = ui.num("--sp-1");
  b.setAttribute("aria-expanded", "true");
  ui.fade(b, { "--o": 1 }, "--dur-fast");
  if (ui.reduce) ui.animate(menu, { opacity: [0, 1] }, { duration: ui.sec("--dur-fast") });
  else { ui.animate(menu, { opacity: 0, scale: .96, y: up ? gap : -gap }, { duration: 0 }); ui.move(menu, { opacity: 1, scale: 1, y: 0 }, "pop", "--dur-fast"); }
  ui.sfx("tick");
  if (d.search && !SHOT) q("[data-q]", menu)?.focus({ preventScroll: true });
}
function closeMenu(instant) {
  if (!M) return;
  const b = M.b; M = null;
  b.setAttribute("aria-expanded", "false"); b.removeAttribute("aria-activedescendant");
  ui.fade(b, { "--o": 0 }, "--dur-fast");
  // 一覧のために伸ばした窓を、中身の高さに戻す（選んだ後に欄の中身が替わるので、次の描画の後で）
  if (menuGrow) { menuGrow = 0; fitHold = 0; requestAnimationFrame(() => fitLater()); }
  if (instant || ui.reduce) { menu.hidden = true; return; }
  ui.fade(menu, { opacity: 0 }, "--dur-fast").then(() => { if (!M) menu.hidden = true; });
}
function hlOpt(i) {
  if (!M) return;
  M.hl = i;
  qa(".st-opt", menu).forEach((o, j) => o.classList.toggle("is-hl", j === i));
  q(`.st-opt[data-i="${i}"]`, menu)?.scrollIntoView({ block: "nearest" });
  M.b.setAttribute("aria-activedescendant", "stOpt" + i);
}
function choose(i) {
  if (!M) return;
  const o = (M.vis || M.d.opts)[i]; if (!o || o.dis) return;
  const b = M.b, d = M.d, sel = b.dataset.sel;
  closeMenu();
  if (o.link) { d.pick(o.v); return; }
  if (o.v !== d.cur) {
    d.pick(o.v);
    const v = q(".v", b); if (v && b.isConnected) v.textContent = o.label;
    if (sel === "mic" || sel === "spk") rerenderRootLater();
    ui.sfx("tick");
  }
  if (b.isConnected) b.focus({ preventScroll: true });
  else q(`[data-sel="${sel}"]`)?.focus({ preventScroll: true });
}
function menuKey(e, b) {
  const open = M && M.b === b;
  const list = open ? (M.vis || M.d.opts) : [], n = list.length;
  const step = (dir) => { let i = M.hl; for (let k = 0; k < n; k++) { i = (i + dir + n) % n; if (!list[i].dis) break; } hlOpt(i); };
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (!open) openMenu(b); else if (n) step(e.key === "ArrowDown" ? 1 : -1); }
  else if (e.key === "Enter" && open) { e.preventDefault(); choose(M.hl); }
  else if (e.key === " " && open && !e.target.matches("input")) { e.preventDefault(); choose(M.hl); }
  else if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); closeMenu(); b.focus({ preventScroll: true }); }
  else if (e.key === "Tab" && open) closeMenu();
}
menu.addEventListener("pointermove", (e) => { const o = e.target.closest(".st-opt"); if (o && M && o.getAttribute("aria-disabled") !== "true") hlOpt(+o.dataset.i); });
menu.addEventListener("click", (e) => { const o = e.target.closest(".st-opt"); if (o) choose(+o.dataset.i); });
document.addEventListener("pointerdown", (e) => { if (M && !menu.contains(e.target) && !M.b.contains(e.target)) closeMenu(); }, true);
document.addEventListener("scroll", (e) => { if (M && !menu.contains(e.target)) closeMenu(true); }, true);

// ---------- エージェントの画面：つなぐ・描き直す ----------
const shake = (el) => { if (!el || ui.reduce) return; const d = ui.num("--sp-1"); ui.animate(el, { x: [0, -d, d, -d / 2, 0] }, { duration: ui.sec("--dur-base") }); };
function bindSel(b) {
  b.addEventListener("click", () => { if (b.getAttribute("aria-disabled") !== "true") toggleMenu(b); });
  b.addEventListener("keydown", (e) => menuKey(e, b));
}
function wireAgents(el) {
  wireList();
  wireFast(q("[data-fastg]", el));
}
// ---------- レスポンスを速くする：スイッチ・やり方・ダウンロードの行・キーの行と欄（動きはエージェントの行の［編集］と同じ） ----------
// fresh：まとまりだけ描き直したとき（スイッチと選ぶ行は、画面ごと描いたときは wire() がつなぐ）
function wireFast(g, fresh = false) {
  if (!g) return;
  const toggle = ui.switchEl(q('[data-sw="fast"]', g), (on) => {
    toggle.set(S.fast.on, true);
    setFast(on);
  });
  if (fresh) {
    qa(".st-choice", g).forEach((b) => b.addEventListener("click", () => pickChoice(b)));
    q(".st-fways", g)?.addEventListener("keydown", (e) => {
      if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
      const bs = qa('.st-choice:not([aria-disabled="true"])', g), i = bs.indexOf(document.activeElement);
      if (i < 0) return;
      e.preventDefault();
      const n = bs[(i + (e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : bs.length - 1)) % bs.length];
      n.focus(); pickChoice(n);
    });
  }
  // まだ選んでいないときは、選べる最初の行に Tab で届くように
  const ways = q(".st-fways", g);
  if (ways && !q('.st-choice[aria-checked="true"]', ways)) { const b = q('.st-choice:not([aria-disabled="true"])', ways); if (b) b.tabIndex = 0; }
  q('[data-act="fresume"]', g)?.addEventListener("click", () => { ui.sfx("tick"); startFastDl(); });
  const row = q("[data-dkrow]", g);
  if (row) bindRow(row, () => toggleDk());
  q('[data-act="dkedit"]', g)?.addEventListener("click", () => toggleDk());
  const form = q("form[data-dkform]", g);
  if (!form) return;
  form.addEventListener("input", (e) => {
    if (!e.target.matches("[data-dkf]")) return;
    S.dk.key = e.target.value; S.dk.err = null;
    const ok = q('[data-act="dksave"]', form);
    ok.setAttribute("aria-disabled", String(!S.dk.key.trim() || S.dk.busy));
    q(".st-err", form)?.remove();
  });
  form.addEventListener("submit", (e) => { e.preventDefault(); dkSave(); });
  form.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeDk(); } });
  qa("[data-act]", form).forEach((b) => b.addEventListener("click", (e) => {
    const a = b.dataset.act;
    if (a === "dkcancel") { e.preventDefault(); closeDk(); }
    if (a === "dktest") testKey(DK, false, true);
  }));
}
/** レスポンスを速くするのまとまりだけ描き直す。grow：まとまりの高さを寄せる（開く・閉じる・やり方を替えた）。
 *  キーの欄は欄の高さだけ寄せる。仕事を分ける行の注記・最初の画面も合わせる */
function refreshFast(focusSel, { grow = false } = {}) {
  const el = viewEl("agents"), g = el && q("[data-fastg]", el);
  if (!g) return null;
  const had = g.contains(document.activeElement);
  const gh0 = g.offsetHeight;
  const f0 = q("form[data-dkform]", g), h0 = f0 ? f0.offsetHeight : 0;
  g.innerHTML = fastBody();
  ui.mount(g);
  qa('[data-s="busy"] .ico', g).forEach(spin);
  spinUp(g);
  wireFast(g, true);
  const f1 = q("form[data-dkform]", g);
  if (grow && !ui.reduce) {
    const gh1 = g.offsetHeight;
    if (gh1 !== gh0) {
      g.style.overflow = "hidden";
      ui.animate(g, { height: gh0 }, { duration: 0 });
      ui.move(g, { height: gh1 }, "morph").then(() => { g.style.height = ""; g.style.overflow = ""; });
      if (gh1 > gh0) qa(".st-fways > *", g).forEach((x) => { ui.animate(x, { opacity: 0 }, { duration: 0 }); ui.fade(x, { opacity: 1 }, "--dur-base"); });
    }
  } else if (f1 && h0 && !ui.reduce) {
    const h1 = f1.offsetHeight;
    if (h1 !== h0) { ui.animate(f1, { height: h0 }, { duration: 0 }); ui.move(f1, { height: h1 }, "morph").then(() => { f1.style.height = ""; }); }
  }
  syncSplitNote();
  rerenderRootLater();
  if (had && focusSel) q(focusSel, g)?.focus({ preventScroll: true });
  return g;
}
const refreshDk = (focusSel) => refreshFast(focusSel);
/** ダウンロードの行だけ、割合と輪と受け取った大きさを直す（行の状態が変わったら行を描き直す） */
function syncFastDl() {
  const g = q("[data-fastg]", viewEl("agents")), row = g && q(".st-fdl", g);
  if (!row) return;
  const d = S.fast.dl;
  if (row.dataset.fdl !== d.st) {
    row.outerHTML = fastDlRow();
    const nr = q(".st-fdl", g); ui.mount(nr); spinUp(nr); qa('[data-s="busy"] .ico', nr).forEach(spin);
    q('[data-act="fresume"]', nr)?.addEventListener("click", () => { ui.sfx("tick"); startFastDl(); });
    if (!ui.reduce) { ui.animate(nr, { opacity: 0 }, { duration: 0 }); ui.fade(nr, { opacity: 1 }, "--dur-fast"); }
    syncSplitNote(); rerenderRootLater();
    return;
  }
  if (d.st !== "run") return;
  const p = Math.max(0, Math.min(100, Math.round((d.got / FAST_BYTES) * 100)));
  const pc = q("[data-pct]", row), rg = q("[data-ring]", row), dim = q(".sub .dim", row);
  if (pc) pc.textContent = `${p}%`;
  if (rg) { rg.innerHTML = ringSVG(p); rg.setAttribute("aria-valuenow", String(p)); }
  if (dim) dim.textContent = f("st.fast.got", { a: gbs(d.got), b: gbs(FAST_BYTES) });
}
/** ON・OFF。ON にしたときは、すぐ使えるやり方があれば選んでおく（キーがある → OpenRouter、ダウンロード済み → この PC） */
async function setFast(on) {
  const F = S.fast;
  let way = F.way;
  if (on && !way) way = decisionKey.st === "ok" && !decisionKey.accountIssue ? "or" : F.dl.st === "ok" && F.mem ? "local" : null;
  if (!SHOT && !await saveFast({ on, way })) return;
  Object.assign(F, { on, way });
  if (!SHOT && on && way === "or") testKey(DK, true, true);
  if (!on) { S.dk = null; if (F.dl.st === "run") F.dl.st = "stop"; }   // OFF にしたら止める（途中までのファイルは残し、次は続きから）
  if (on && F.mem && F.way === "local" && !["run", "verify", "ok"].includes(F.dl.st)) startFastDl();
  refreshFast('[data-sw="fast"]', { grow: true });
}
/** やり方を選ぶ。この PC で動かす → そのままダウンロードを始める。OpenRouter → キーが無ければ欄を開く */
async function pickWay(v) {
  const F = S.fast;
  if (!SHOT && !await saveFast({ on: F.on, way: v })) return;
  if (F.way === "local" && F.dl.st === "run") F.dl.st = "stop";
  F.way = v; S.dk = null;
  if (!SHOT && v === "or") testKey(DK, true, true);
  ui.sfx("tick");
  if (v === "local" && !["ok", "run", "verify"].includes(F.dl.st)) startFastDl();
  const needKey = v === "or" && decisionKey.st === "unset";
  if (needKey) S.dk = { key: "", busy: false, err: null };
  const g = refreshFast(`.st-choice[data-v="${v}"]`, { grow: true });
  const ck = g && q(`.st-choice[data-v="${v}"] .ckin`, g);
  if (ck && !ui.reduce) { ui.animate(ck, { opacity: 0, scale: .5 }, { duration: 0 }); ui.move(ck, { opacity: 1, scale: 1 }, "pop"); }
  if (needKey) q("[data-dkf]", g)?.focus({ preventScroll: true });
  // 開いた欄・行が下に隠れないように、伸びきってから見える所まで送る
  wait("--dur-base").then(() => q(".st-fways > :last-child", g)?.scrollIntoView({ block: "nearest", behavior: ui.reduce ? "auto" : "smooth" }));
}
/** ダウンロード（画面写しでは見本の速さで進める。本物は onboarding:startDownload と同じ口・onboarding:progress と同じ知らせ） */
let fastRun = 0;
async function startFastDl() {
  const d = S.fast.dl, id = ++fastRun, alive = () => id === fastRun && S.fast.on && S.fast.way === "local";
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
  d.st = "ok"; syncFastDl(); ui.sfx("done"); say(t("st.fast.ready"));
  flash(q(".st-fdl", viewEl("agents")));
}
/** 仕事を分ける行の注記（レスポンスを速くするが使えないと、すべて軽い仕事に振り分ける） */
function syncSplitNote() {
  const tx = q("[data-splitg] .st-item .tx", viewEl("agents")); if (!tx) return;
  const html = splitNote();
  let sub = q(".sub", tx);
  if (!html) { if (sub) { if (ui.reduce) sub.remove(); else ui.fade(sub, { opacity: 0 }, "--dur-fast").then(() => sub.remove()); } return; }
  const fresh = !sub;
  if (fresh) { tx.insertAdjacentHTML("beforeend", '<span class="sub"></span>'); sub = q(".sub", tx); }
  sub.innerHTML = html; ui.mount(sub);
  if (fresh && !ui.reduce) { ui.animate(sub, { opacity: 0, y: -ui.num("--sz-rise") }, { duration: 0 }); ui.move(sub, { opacity: 1, y: 0 }, "pop"); }
}
async function openDk({ instant = false } = {}) {
  if (S.edit) await closeEdit();
  S.dk = { key: "", busy: false, err: null };
  const g = refreshDk();
  const form = g && q("form[data-dkform]", g);
  if (instant) return;
  await growIn(form);
  q("[data-dkf]", g)?.focus({ preventScroll: true });
  form?.scrollIntoView({ block: "nearest", behavior: "smooth" });
}
async function closeDk() {
  if (!S.dk) return;
  const form = q("form[data-dkform]", viewEl("agents"));
  if (form && !ui.reduce) await ui.move(form, { height: 0, opacity: 0 }, "morph", "--dur-fast");
  S.dk = null;
  refreshDk('[data-act="dkedit"]');
  q('[data-act="dkedit"]', viewEl("agents"))?.focus({ preventScroll: true });
}
const toggleDk = () => (S.dk ? closeDk() : openDk());
// 確かめて保存：新しいキーを OpenRouter で確かめてから保存する。画面写しは打った値で結果を決める（bad → キーが違います、stop → 利用停止中）
async function dkSave() {
  const d = S.dk; if (!d || d.busy) return;
  const value = d.key.trim(); if (!value) return;
  const g = q("[data-fastg]", viewEl("agents")), form = q("form[data-dkform]", g), ok = q('[data-act="dksave"]', form);
  d.busy = true; d.err = null;
  ok.textContent = t("pt.testing"); ok.setAttribute("aria-disabled", "true");
  qa("input", form).forEach((x) => { x.readOnly = true; });
  say(t("pt.testing"));
  let r;
  if (SHOT) {
    await wait("--dur-beat", 2);
    r = /bad/i.test(value) ? { ok: false, error: "key" } : /stop/i.test(value) ? { ok: false, error: "key", issue: "billing" } : { ok: true, ms: 380 };
  } else r = await verifyFast(value);
  d.busy = false; d.key = "";   // 値を画面に残さない
  if (S.dk !== d) return;
  if (!r.ok && !r.issue) {
    d.err = r.error || "net";
    const ng = refreshDk();
    shake(q("form[data-dkform] .st-err .st-stat", ng));
    ui.sfx("off"); say(errText(d.err, { a: PA, c: DK, m: "" }));
    q("[data-dkf]", ng)?.focus({ preventScroll: true });
    return;
  }
  Object.assign(decisionKey, r.ok ? { st: "ok", ms: r.ms ?? null, accountIssue: null } : { st: "failed", ms: null, accountIssue: r.issue });
  if (!SHOT && dkShared()) testKey(DK, true);
  const form1 = q("form[data-dkform]", g);
  if (form1 && !ui.reduce) await ui.move(form1, { height: 0, opacity: 0 }, "morph", "--dur-fast");
  S.dk = null;
  const ng = refreshDk();
  rerenderList();
  flash(q("[data-dkrow]", ng));
  if (r.ok) { say(t("st.dk.saved")); ui.sfx("done"); }
  else { say(stoppedText(r.issue, connName(DK))); ui.sfx("off"); }
  q('[data-act="dkedit"]', ng)?.focus({ preventScroll: true });
}
function bindRow(row, onClick = () => toggleEdit(+row.dataset.row)) {
  // 行のほかの所を押しても編集を開く（中のボタン・つまみ・リンクは除く）。ホバー・押す・光らせるは .st-row と同じ変数
  const inner = (e) => e.target.closest("button, a, input");
  row.addEventListener("pointerenter", () => ui.fade(row, { "--h": 1 }, "--dur-fast"));
  row.addEventListener("pointerleave", () => { ui.fade(row, { "--h": 0, "--p": 0 }, "--dur-base"); ui.move(row, { scale: 1 }, "press"); });
  row.addEventListener("pointerdown", (e) => { if (inner(e) || e.button !== 0) return; ui.fade(row, { "--p": 1 }, "--dur-fast"); ui.move(row, { scale: ui.num("--press-row") }, "press"); });
  row.addEventListener("pointerup", () => { ui.fade(row, { "--p": 0 }, "--dur-base"); ui.move(row, { scale: 1 }, "press"); });
  row.addEventListener("click", (e) => { if (inner(e)) return; onClick(); });
}
function wireList() {
  const body = q("[data-tierbody]", viewEl("agents")); if (!body) return;
  qa(".st-cand.is-edit", body).forEach((row) => bindRow(row));
  qa('[data-act="edit"]', body).forEach((b) => b.addEventListener("click", () => toggleEdit(+b.dataset.i)));
  qa('[data-act="add"]', body).forEach((b) => b.addEventListener("click", () => openAdd()));
  qa("[data-cli]", body).forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); cliAct(b.dataset.cli, b.dataset.a, b); }));
  qa(".st-grip", body).forEach((g) => {
    g.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      const i = +g.closest(".st-li").dataset.i;
      moveCand(i, i + (e.key === "ArrowUp" ? -1 : 1), true);
    });
    g.addEventListener("pointerdown", (e) => dragStart(e, g));
  });
  const form = q("form[data-aform]", body);
  if (!form) return;
  form.addEventListener("input", (e) => {
    const k = e.target.dataset.af; if (!k) return;
    D()[k] = e.target.value; S.edit.err = null;
    syncForm(form);
  });
  form.addEventListener("submit", (e) => { e.preventDefault(); saveEdit(); });
  form.addEventListener("keydown", (e) => { if (e.key === "Escape" && !M) { e.preventDefault(); e.stopPropagation(); closeEdit(); } });
  qa("[data-act]", form).forEach((b) => b.addEventListener("click", (e) => {
    const a = b.dataset.act;
    if (a === "cancel") { e.preventDefault(); closeEdit(); }
    if (a === "rm") { e.preventDefault(); if (b.getAttribute("aria-disabled") !== "true") removeCand(); }
    if (a === "test") testKey(D().c);
  }));
}
// 入力のたびに：押せるか・ボタンの言葉だけ直す（欄は描き直さない）
function syncForm(form) {
  const st = formState(), ok = q('[data-act="save"]', form);
  ok.setAttribute("aria-disabled", String(st.off));
  ok.textContent = saveLabel(st);
}
// 並びのグループだけ描き直す（飛ばす使用率・最初の画面も合わせる）。焦点は同じ所に戻す
function rerenderList(focusSel) {
  const el = viewEl("agents"), body = q("[data-tierbody]", el);
  if (!body) return null;
  const had = el.contains(document.activeElement);
  body.innerHTML = listBody();
  ui.mount(body);
  qa("[data-sel]", body).forEach(bindSel);
  qa('[data-s="busy"] .ico', body).forEach(spin);
  wireList();
  syncSkip();
  rerenderRootLater();
  if (!S.dk && q("[data-fastg]", el)) refreshDk();   // Pleiad Agent · OpenRouter のキーは「OpenRouter で動かす」と同じ
  if (had && focusSel) q(focusSel, el)?.focus({ preventScroll: true });
  return body;
}
function syncSkip() {
  const el = viewEl("agents"), g = q("[data-skipg]", el);
  if (needSkip() && !g) {
    el.insertAdjacentHTML("beforeend", skipGroup());
    const ng = q("[data-skipg]", el); ui.mount(ng); qa("[data-sel]", ng).forEach(bindSel);
    if (!ui.reduce) { ui.animate(ng, { opacity: 0, y: ui.num("--sz-rise") }, { duration: 0 }); ui.move(ng, { opacity: 1, y: 0 }, "pop"); }
    watchFit(el);
  } else if (!needSkip() && g) {
    if (ui.reduce) g.remove(); else ui.move(g, { opacity: 0, y: ui.num("--sz-rise") }, "pop", "--dur-fast").then(() => g.remove());
  } else if (g) { const v = q('[data-sel="skip"] .v', g); if (v) v.textContent = f("st.skipat.v", { p: S.skipAt }); }
}
// 欄を開いたまま中身を描き直す（高さは寄せる）
function refreshForm(focusSel) {
  const form0 = q("form[data-aform]", viewEl("agents")), h0 = form0 ? form0.offsetHeight : 0;
  const body = rerenderList(focusSel);
  const form = body && q("form[data-aform]", body);
  if (form && h0 && !ui.reduce) {
    const h1 = form.offsetHeight;
    if (h1 !== h0) { ui.animate(form, { height: h0 }, { duration: 0 }); ui.move(form, { height: h1 }, "morph").then(() => { form.style.height = ""; }); }
  }
  return body;
}

// ---------- 編集を開く・閉じる（動きは「エージェントを足す」と同じ） ----------
async function growIn(form) {
  if (!form || ui.reduce) return;
  const h = form.offsetHeight;
  ui.animate(form, { height: 0, opacity: 0 }, { duration: 0 });
  await ui.move(form, { height: h, opacity: 1 }, "morph", "--dur-base");
  form.style.height = "";
}
async function shrinkOut(instant) {
  const form = q("form[data-aform]", viewEl("agents"));
  if (form && !instant && !ui.reduce) await ui.move(form, { height: 0, opacity: 0 }, "morph", "--dur-fast");
}
const formOf = (e) => Object.assign({ key: "", name: "", url: "", c: "" }, clone(e), viaConn(e) && S.custom[e.c] ? { name: S.custom[e.c].name, url: S.custom[e.c].url } : {});
async function openEdit(i, { instant = false } = {}) {
  if (S.edit) { closeMenu(true); await shrinkOut(true); }
  if (S.dk) { S.dk = null; refreshDk(); }
  const e = cur()[i]; if (!e) return;
  S.edit = { i, add: false, busy: false, err: null, from: clone(e), d: formOf(e) };
  const body = rerenderList();
  if (!instant) { await growIn(q("form[data-aform]", body)); q('form [data-sel="aa"]', body)?.focus({ preventScroll: true }); }
}
function toggleEdit(i) {
  if (S.edit && !S.edit.add && S.edit.i === i) closeEdit();
  else openEdit(i);
}
// 足す欄の最初の選択：Fireworks のキーがあれば Pleiad Agent · Fireworks（並びに無ければ）、無ければログイン中のいちばん上のエージェント
function defaultAdd() {
  const list = cur();
  if (keyState("fw").st === "ok" && !list.some((e) => e.a === PA && e.c === "fw")) return { a: PA, c: "fw", m: "" };
  const a = AGENT_IDS.find((x) => x !== PA && cliSt(x) === "on" && !list.some((e) => e.a === x));
  return a ? { a, m: "" } : { a: PA, c: "fw", m: "" };
}
async function openAdd({ instant = false, d = null } = {}) {
  if (S.edit) { closeMenu(true); await shrinkOut(true); }
  if (S.dk) { S.dk = null; refreshDk(); }
  const d0 = { ...formOf(defaultAdd()), ...(d || {}) };
  S.edit = { add: true, busy: false, err: null, from: clone(d0), d: d0 };
  const body = rerenderList();
  if (!instant) { await growIn(q("form[data-aform]", body)); q('form [data-sel="aa"]', body)?.focus({ preventScroll: true }); }
}
async function closeEdit() {
  if (!S.edit) return;
  closeMenu(true);
  const wasAdd = S.edit.add, i = S.edit.i;
  await shrinkOut(false);
  S.edit = null;
  rerenderList(wasAdd ? '[data-act="add"]' : `[data-act="edit"][data-i="${i}"]`);
}
// 確かめる：Pleiad Agent はキー（新しいキーなら確かめてから保存）とモデルの応答、カスタムは本体の接続試験、CLI はログインと応答
async function verifyEntry(st) {
  const d = D(), value = (d.key || "").trim();
  if (SHOT) { await wait("--dur-beat"); return { ok: true, ms: 470, c: d.c === CUSTOM ? DEMO_CUSTOM : d.c }; }
  if (!st.pa) return testAgent(profileOf(dEntry()));
  if (st.custom) {
    const c = d.c === CUSTOM ? newCustomRef() : d.c;
    const info = { name: (d.name || "").trim() || hostOf(d.url) || t("pt.conn.custom"), url: (d.url || "").trim() };
    const r = await testAgent(profileOf({ a: d.a, c, m: d.m || "" }, { ...S.custom, [c]: info }), value || undefined);
    const issue = issueOf(r);
    if ((r.ok || issue) && value) { try { await api.invoke("secrets:set", { name: c, value }); } catch { return { ok: false, error: "save" }; } }
    if (r.ok || issue) S.custom[c] = info;
    return { ...r, issue, c };
  }
  if (d.a !== PA) {
    const r = await verifyCli(dEntry(), S.custom, value);
    return { ...r, issue: issueOf(r), c: d.c };
  }
  const r = value ? await verifyKey(d.c, value, d.m || "") : await verifySaved(d.c, d.m || "");
  return { ...r, issue: r.issue || null, c: d.c };
}
// 保存（足す）：エージェント・接続先を替えた・キーを打ったときは確かめてから。モデルだけならそのまま保存
async function saveEdit() {
  const st = formState(); if (st.off) return;
  const E = S.edit, d = E.d, el = viewEl("agents");
  const form = q("form[data-aform]", el), ok = form && q('[data-act="save"]', form);
  let c = d.c;
  if (st.verify) {
    E.busy = true; E.err = null;
    if (ok) { ok.textContent = t("pt.testing"); ok.setAttribute("aria-disabled", "true"); }
    qa("input", form).forEach((x) => { x.readOnly = true; });
    say(t("pt.testing"));
    const changedKey = st.pa && c === DK && !!d.key?.trim();
    const r = await verifyEntry(st);
    E.busy = false; d.key = "";   // 値を画面に残さない
    if (S.edit !== E) return;
    if (!r.ok && !r.issue) {
      E.err = r.error || "net";
      const body = refreshForm();
      shake(q("form[data-aform] .st-err .st-stat", body));
      ui.sfx("off"); say(errText(E.err, dEntry()));
      return;
    }
    c = r.c ?? c;
    if (changedKey && S.fast.on && S.fast.way === "or") testKey(DK, true, true);
    if (st.pa) Object.assign(keyState(c), r.ok ? { st: "ok", ms: r.ms ?? keyState(c).ms, accountIssue: null } : { st: "failed", ms: null, accountIssue: r.issue });
  }
  d.key = "";
  if (st.custom && !st.verify) S.custom[c] = { ...S.custom[c], name: (d.name || "").trim() || hostOf(d.url), url: (d.url || "").trim() };
  const entry = st.pa ? { a: d.a, c, m: d.m || "" } : { a: d.a, m: d.m || "" };
  const add = E.add, from = E.from, i = add ? cur().length : E.i;
  await shrinkOut(false);
  if (add) cur().push(entry);
  else if (S.split) { for (const k of TABS) S.tiers[k] = uniq(S.tiers[k].map((e) => (sameEntry(e, from) ? clone(entry) : e))); }
  else S.list[i] = entry;
  S.edit = null;
  saveAgents();
  const body = rerenderList();
  const li = q(`.st-li[data-i="${Math.min(i, cur().length - 1)}"]`, body);
  if (add && li && !ui.reduce) { ui.animate(li, { opacity: 0, y: -ui.num("--sz-rise") }, { duration: 0 }); ui.move(li, { opacity: 1, y: 0 }, "pop"); }
  flash(li && q(".st-cand", li));
  say(f(add ? "st.c.added" : "st.c.saved", { name: nameOf(entry) })); ui.sfx("done");
  q(add ? '[data-act="add"]' : `[data-act="edit"][data-i="${i}"]`, body)?.focus({ preventScroll: true });
}
async function removeCand() {
  const list = cur(); if (list.length <= 1 || !S.edit || S.edit.add) return;
  const i = S.edit.i, li = q(`.st-li[data-i="${i}"]`, viewEl("agents")), [gone] = [list[i]];
  closeMenu(true);
  if (li && !ui.reduce) await ui.move(li, { opacity: 0, height: 0, paddingTop: 0, paddingBottom: 0, scale: .98 }, "morph", "--dur-fast");
  list.splice(i, 1);
  S.edit = null;
  saveAgents();
  const body = rerenderList();
  q(`[data-act="edit"][data-i="${Math.min(i, list.length - 1)}"]`, body)?.focus({ preventScroll: true });
  say(f("st.c.removed", { name: nameOf(gone) })); ui.sfx("close");
}
// 保存してあるキーを確かめ直す（キーの値は画面に来ない）。quiet は裏で確かめるとき（変わったときだけ描き直す）
async function testKey(c, quiet = false, decision = false) {
  const k = decision ? decisionKey : keyState(c);
  if (k.st === "testing" || k.st === "unset") return;
  const prev = { ...k };
  if (!quiet) { k.st = "testing"; S.edit ? refreshForm('form [data-act="test"]') : rerenderList(); if (c === DK) refreshDk('[data-act="dktest"]'); }
  let r;
  // 画面写し：使えなくなったキー・止まっているキーは、確かめ直しても同じ結果
  if (SHOT) { await wait("--dur-beat", 2); r = prev.accountIssue ? { ok: false, error: "key", issue: prev.accountIssue } : prev.st === "failed" ? { ok: false, error: "key" } : { ok: true, ms: prev.ms || 470 }; }
  else if (decision) r = await verifyFast();
  else if (isCustomConn(c)) r = await testAgent(profileOf({ a: PA, c, m: "" }, S.custom));
  else {
    const raw = await api.invoke("secrets:test", { name: PROV[c].secret, model: PROV[c].test || undefined }).catch(() => ({ ok: false, error: "net" }));
    r = { ok: raw.ok, ms: raw.ms, error: raw.error, message: raw.detail, issue: raw.issue };
  }
  // secrets:test は鍵とモデル（既定のモデルなら候補を順に）を試し、アカウントの停止なら応答の本文から決めた issue を返す
  const issue = isCustomConn(c) ? issueOf(r) : r.issue || null;
  if (quiet && r.error === "net" && !issue) { Object.assign(k, prev); return; }
  Object.assign(k, { st: r.ok ? "ok" : "failed", ms: r.ok ? r.ms ?? prev.ms : prev.ms, accountIssue: issue });
  if (quiet && prev.st === k.st && prev.accountIssue === issue) return;
  if (S.view === "agents") { if (S.edit) refreshForm('form [data-act="test"]'); else rerenderList(); if (c === DK) refreshDk('[data-act="dktest"]'); }
  if (S.view === "root") render("root");
  if (quiet) return;
  const stEl = q("form[data-aform] .st-fld.is-stat .st-stat", viewEl("agents")) || (c === DK ? q("form[data-dkform] .st-fld.is-stat .st-stat", viewEl("agents")) : null);
  if (r.ok) { if (stEl) ui.bulge(stEl, 1.12); ui.sfx("done"); say(t("pt.ok")); }
  else { shake(stEl); ui.sfx("off"); say(issue ? stoppedText(issue, connName(c)) : errText(r.error, { a: PA, c, m: "" })); }
}

// ---------- ログイン（行と欄の両方から。Pleiad の［ログイン］［ログインし直す］［インストール］［状態を確認］） ----------
async function cliAct(act, a, b) {
  if (act === "install") {
    const url = cliOf(a)?.installUrl;
    if (b) ui.bulge(b);
    ui.sfx("tick");
    if (url && !SHOT) window.open(url, "_blank", "noopener");
    return;
  }
  if (act === "cancel") { if (!SHOT) cancelLogin(a); delete S.pending[a]; afterCli(a); return; }
  if (act === "check") {
    S.pending[a] = "check"; afterCli(a);
    await refreshCli(a);
    delete S.pending[a]; afterCli(a, cliSt(a) === "on");
    return;
  }
  // login
  S.pending[a] = "login"; ui.sfx("tick"); afterCli(a);
  say(t("pt.st.pending"));
  if (SHOT) return;   // 画面写し：待っている形で止める
  const r = await startLogin(a);
  if (S.pending[a] !== "login") return;   // やめた
  delete S.pending[a];
  await refreshCli(a);
  const on = cliSt(a) === "on";
  afterCli(a, on);
  if (!on && r.error !== "cancelled") { ui.sfx("off"); say(f("st.err.login", { agent: AGENT_NAME[a] })); }
}
/** CLI の状態が変わったら、開いている所（並び・欄・最初の画面）を描き直す。done はログインが済んだ（印をふくらませる） */
function afterCli(a, done) {
  if (S.view === "root") render("root");
  if (S.view !== "agents") return;
  const body = S.edit ? refreshForm() : rerenderList();
  if (!body || !done) return;
  qa(".st-cand", body).filter((r) => cur()[+r.dataset.row]?.a === a).forEach((r) => { const s = q(".l3 .st-stat", r); if (s) ui.bulge(s, 1.12); });
  const st = S.edit?.d.a === a ? q("form .st-fld.is-stat .st-stat", body) : null;
  if (st) ui.bulge(st, 1.12);
  ui.sfx("done"); say(t("pt.st.on"));
}

// ---------- 並べ替え（つまみを引く・矢印キー） ----------
function moveCand(i, j, kb) {
  const list = cur(); if (j < 0 || j >= list.length) return;
  const before = qa(".st-li", q("[data-cands]", viewEl("agents"))).map((li) => li.getBoundingClientRect().top);
  const order = list.map((_, k) => k);
  const [c] = list.splice(i, 1); list.splice(j, 0, c);
  const [o] = order.splice(i, 1); order.splice(j, 0, o);
  S.edit = null;
  saveAgents();
  const body = rerenderList();
  const lis = qa(".st-li", body);
  lis.forEach((li, k) => {
    const dy = (before[order[k]] ?? 0) - li.getBoundingClientRect().top;
    if (dy && !ui.reduce) { ui.animate(li, { y: dy }, { duration: 0 }); ui.move(li, { y: 0 }, "slide"); }
  });
  if (kb) q(".st-grip", lis[j])?.focus({ preventScroll: true });
  say(f("st.c.moved", { name: nameOf(c), n: j + 1 })); ui.sfx("tick");
}
function dragStart(e, g) {
  if (e.button !== 0) return;
  const li = g.closest(".st-li"), row = q(".st-cand", li), ol = li.parentElement, i0 = +li.dataset.i;
  const lis = qa(".st-li", ol), y0 = e.clientY;
  const mids = lis.map((x) => { const r = x.getBoundingClientRect(); return r.top + r.height / 2; });
  const hgt = li.getBoundingClientRect().height + ui.num("--sp-0");
  let to = i0;
  g.setPointerCapture(e.pointerId);
  row.classList.add("is-lift"); ui.move(li, { scale: ui.num("--press-lift") }, "pop"); ui.sfx("tick");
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
    row.classList.remove("is-lift");
    if (to === i0) { ui.move(li, { y: 0, scale: 1 }, "pop"); return; }
    const list = cur(), [c] = list.splice(i0, 1); list.splice(to, 0, c);
    S.edit = null;
    saveAgents();
    const body = rerenderList();
    const nl = qa(".st-li", body)[to];
    if (nl && !ui.reduce) { ui.animate(nl, { scale: ui.num("--press-lift") }, { duration: 0 }); ui.move(nl, { scale: 1 }, "pop"); }
    q(".st-grip", nl)?.focus({ preventScroll: true });
    say(f("st.c.moved", { name: nameOf(c), n: to + 1 }));
  };
  g.addEventListener("pointermove", onMove); g.addEventListener("pointerup", onUp); g.addEventListener("pointercancel", onUp);
}

// ---------- 仕事ごとに分ける（段のタブ）----------
async function swapTier(v) {
  const from = TABS.indexOf(S.tier), to = TABS.indexOf(v);
  closeMenu(true);
  S.tier = v; S.edit = null;
  const body = q("[data-tierbody]", viewEl("agents"));
  const h0 = body.offsetHeight, dx = (to > from ? 1 : -1) * ui.num("--sp-5");
  if (!ui.reduce) await ui.move(body, { opacity: 0, x: -dx }, "slide", "--dur-fast");
  rerenderList();
  if (ui.reduce) return;
  const h1 = body.offsetHeight;
  ui.animate(body, { x: dx, height: h0 }, { duration: 0 });
  ui.move(body, { opacity: 1, x: 0, height: h1 }, "morph").then(() => { body.style.height = ""; });
  ui.animate(qa(".st-li", body), { opacity: [0, 1], y: [ui.num("--sz-rise"), 0] }, { duration: ui.sec("--dur-base"), delay: ui.stagger(ui.sec("--dur-stagger")) });
}
// ON：並びのグループの頭に段のタブと「向く仕事」が下りてきて、段ごとの並びになる。段ごとの並びがまだ分かれていなければ、今の並びを 4 つの段に写す。
// OFF：タブが消えて分けないときの並びに戻る。段ごとの並びは消さずに持っておく
async function setSplit(on) {
  if (S.split === on) return;
  closeMenu(true);
  const el = viewEl("agents"), g = q("[data-listg]", el), h0 = g.offsetHeight;
  if (!on && !ui.reduce) await Promise.all(qa("[data-tierbar], .st-fits", g).map((x) => ui.fade(x, { opacity: 0 }, "--dur-fast")));
  const same = S.tiers && TABS.every((k) => S.tiers[k].length === S.tiers.light.length && S.tiers[k].every((e, j) => sameEntry(e, S.tiers.light[j])));
  if (on && (!S.tiers || same)) S.tiers = Object.fromEntries(TABS.map((k) => [k, clone(S.list)]));
  S.split = on; S.edit = null;
  saveAgents();
  g.innerHTML = `${tierBar()}<div class="st-tierbody" data-tierbody>${listBody()}</div>`;
  ui.mount(g);
  qa("[data-sel]", g).forEach(bindSel);
  qa('[data-seg="tier"]', g).forEach((s) => ui.segmented(s, (val) => swapTier(val)));
  qa('[data-s="busy"] .ico', g).forEach(spin);
  wireList(); syncSkip(); rerenderRootLater(); watchFit(el);
  refreshDk();   // 判断モデルが使えないときの注記と、未設定の見え方（分けているときだけ黄色）
  ui.sfx("tick");
  if (ui.reduce) return;
  const h1 = g.offsetHeight;
  ui.animate(g, { height: h0 }, { duration: 0 });
  ui.move(g, { height: h1 }, "morph").then(() => { g.style.height = ""; });
  if (on) {
    const heads = qa("[data-tierbar], .st-fits", g);
    ui.animate(heads, { opacity: 0, y: -ui.num("--sz-rise") }, { duration: 0 });
    ui.animate(heads, { opacity: 1, y: 0 }, { type: "spring", ...ui.spring("pop"), delay: ui.stagger(ui.sec("--dur-stagger"), { startDelay: ui.sec("--dur-fast") }) });
  }
}

// ---------- 操作の権限：macOS の許可 ----------
async function grant(k) {
  const pv = () => "perm";
  S.perm[k] = null; rerender(pv()); ui.sfx("tick");
  if (SHOT) return;
  const MK = { ax: "acc", screen: "scr", mic: "mic" };
  api.invoke("settings:openMacPerm", { k: MK[k] }).catch(() => {});
  for (let i = 0; i < 90 && S.perm[k] === null; i++) {
    await wait("--dur-beat", 2);
    const got = await api.invoke("settings:macPerms").catch(() => null);
    if (got?.[MK[k]]) {
      S.perm[k] = true; if (S.view === "perm") rerender(pv());
      const st = qa("[data-os] .st-stat", viewEl("perm"))[["ax", "screen", "mic"].indexOf(k)];
      st && ui.bulge(st, 1.12); ui.sfx("done");
      return;
    }
  }
  if (S.perm[k] === null) { S.perm[k] = false; if (S.view === "perm") rerender(pv()); }
}

// ---------- 秘密情報：足す・2 回押して消す ----------
/** 保存・削除に失敗したときの知らせ。形の中に理由を出して読み上げ、入れた値は残したままやり直せる */
function secFail(form, focus) {
  const text = t("st.sec.fail");
  let err = q(".st-err", form);
  if (!err) {
    err = document.createElement("p");
    err.className = "st-err";
    err.setAttribute("role", "alert");
    form.insertBefore(err, q(".acts", form));
  }
  err.innerHTML = stat("danger", text);
  shake(err.querySelector(".st-stat"));
  ui.sfx("off");
  say(text);
  (focus || q("input", form))?.focus({ preventScroll: true });
}
function wireSecret(el) {
  qa("[data-act]", el).forEach((b) => b.addEventListener("click", (e) => {
    const a = b.dataset.act, kind = b.dataset.k, i = +b.dataset.i;
    if (a === "sopen-key" || a === "sopen-login") openSecForm(a.slice(6));
    if (a === "scancel") { e.preventDefault(); closeSecForm(); }
    if (a === "sedit") { S.secEdit = i; S.secForm = null; S.delArm = null; render("secret"); q("form[data-sedit] input", viewEl("secret"))?.focus(); }
    if (a === "secancel") { e.preventDefault(); S.secEdit = null; rerender("secret", `[data-row="login${i}"] [data-act="sedit"]`); }
    if (a === "del1") armDel(kind, i);
    if (a === "del2") doDel(kind, i);
  }));
  qa("form[data-sedit]", el).forEach((form) => {
    const i = +form.dataset.sedit, [user, pass] = qa("input", form), ok = q('[data-act="sesave"]', form);
    const back = () => { S.secEdit = null; rerender("secret", `[data-row="login${i}"] [data-act="sedit"]`); };
    form.addEventListener("input", () => ok.setAttribute("aria-disabled", String(!user.value.trim())));
    form.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); back(); } });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!user.value.trim()) return;
      const r = S.logins[i], v = { user: user.value.trim(), pass: pass.value };
      if (!SHOT) {
        try { await api.invoke("secrets:set", { name: LOGIN + r.site, value: v.pass, user: v.user }); }
        catch { secFail(form, pass); return; }
      }
      pass.value = "";   // 値を画面に残さない（保存できたときだけ）
      r.user = v.user;
      back();
      flash(q(`[data-row="login${i}"]`, viewEl("secret"))); say(f("st.sec.saved", { name: r.site })); ui.sfx("done");
    });
  });
  qa("form[data-sform]", el).forEach((form) => {
    const kind = form.dataset.sform, ins = qa("input", form), ok = q('[data-act="sadd"]', form);
    form.addEventListener("input", () => ok.setAttribute("aria-disabled", String(!ins.every((x) => x.value.trim()))));
    form.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSecForm(); } });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!ins.every((x) => x.value.trim())) return;
      const v = Object.fromEntries(ins.map((x) => [x.dataset.f, x.value.trim()]));
      let name;
      if (kind === "key") {
        name = v.n.toUpperCase().replace(/[^A-Z0-9_]/g, "_");
        if (!SHOT) {
          try { await api.invoke("secrets:set", { name, value: v.v }); }
          catch { secFail(form); return; }
        }
        S.secrets = S.secrets.filter((x) => x.n !== name).concat({ n: name });
      } else {
        name = v.site;
        if (!SHOT) {
          try { await api.invoke("secrets:set", { name: LOGIN + v.site, value: v.pass, user: v.user }); }
          catch { secFail(form); return; }
        }
        S.logins = S.logins.filter((x) => x.site !== v.site).concat({ site: v.site, user: v.user });
      }
      ins.forEach((x) => { x.value = ""; });   // 値を画面に残さない（保存できたときだけ）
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
  if (!SHOT) {
    try { await api.invoke("secrets:delete", { name: kind === "key" ? name : LOGIN + name }); }
    catch {
      // 消せなかった。行は残し、消すボタンを戻して理由を言う
      const text = f("st.sec.delFail", { name });
      shake(row); ui.sfx("off"); say(text);
      rerender("secret", `[data-row="${kind}${i}"] [data-act="del1"]`);
      return;
    }
  }
  if (row && !ui.reduce) await ui.move(row, { height: 0, opacity: 0, paddingTop: 0, paddingBottom: 0 }, "morph", "--dur-fast");
  (kind === "key" ? S.secrets : S.logins).splice(i, 1);
  render("secret"); say(f("st.sec.removed", { name })); ui.sfx("close");
  q(`[data-act="sopen-${kind}"]`, viewEl("secret"))?.focus({ preventScroll: true });
}

// ---------- キャラ：名前・声・見た目 ----------
function wireChar(el) {
  const inp = q("[data-name]", el);
  inp.addEventListener("input", () => { S.prof.name = inp.value; names(); saveChar(); });
  inp.addEventListener("blur", () => { if (!inp.value.trim()) { inp.value = ""; S.prof.name = ""; names(); } });
  q("[data-note]", el).addEventListener("input", (e) => { S.prof.note = e.target.value; saveChar(); });
  q('[data-act="vplay"]', el).addEventListener("click", () => (S.speech ? stopSample() : sample()));
  wireLooks(q(".st-looks", el), (v) => setLook(v));
  prevCh = A.createCharacter(q("[data-prev]", el), { state: "on", interactive: false, reduce: S.prof.reduceMotion });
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
  if (S.view === "call") { stopMeter(); if (v !== "call") { S.veArm = false; void enroll.close(); } }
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
  if (v === "agents") target = q("[data-listg]", el);
  if (!target) return;
  target.scrollIntoView({ block: "nearest", behavior: ui.reduce ? "auto" : "smooth" });
  flash(target);
  q("[data-act]", target)?.focus({ preventScroll: true });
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
  closeMenu(true); stopMeter(); S.speech?.stop(); void enroll.close();
  clearTimeout(saveT);
  await flushSave();
  ui.sfx("close");
  if (!ui.reduce) await ui.move(sheet, { opacity: 0, scale: .96 }, "slide", "--dur-fast");
  window.close();
}
$("close").addEventListener("click", () => closeWin());
// 言葉（見出しの右）。節は増やさない。押すとこの窓にすぐ当て、保存で全部の窓に配る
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
addEventListener("resize", () => { if (menuGrow && M) { place(); return; } closeMenu(true); });
addEventListener("albireo:lang", () => { render(S.view); setTitle(S.view, true); if (S.view !== "root") render("root"); });

// ---------- 本物のデータを読む ----------
function readAgents(s) {
  S.custom = {};
  const byId = new Map();
  for (const p of s.agents || []) {
    const e = entryOf(p); if (!e) continue;
    byId.set(p.id, { a: e.a, ...(e.c ? { c: e.c } : {}), m: e.m });
    if (viaConn(e) && isCustomConn(e.c)) S.custom[e.c] = { name: p.name || String(p.label || "").split(" · ").slice(1).join(" · ") || t("pt.conn.custom"), url: p.baseUrl || "" };
  }
  const enabled = (s.agents || []).filter((p) => p.enabled !== false).map((p) => byId.get(p.id)).filter(Boolean);
  const pick = (ids) => uniq(ids ? ids.map((id) => byId.get(id)).filter(Boolean) : enabled).map(clone);
  const r = s.routing || {};
  S.list = pick(r.list);
  S.tiers = r.tiers ? { ...Object.fromEntries(TIERS.map((k) => [k, pick(r.tiers[k])])), pc: pick(r.pc) } : null;
  S.split = !!r.split && !!S.tiers;
  if (S.split && !TABS.includes(S.tier)) S.tier = "normal";
}
function readSettings(s) {
  base = s;
  applyLanguage(s);
  const c = s.call || {};
  S.call = { mic: c.micId || "", spk: c.speakerId || "", speed: c.speed || "mid", barge: c.barge !== false,
    stt: c.stt === "cohere-nano" ? "nano" : c.stt === "cohere-gpu" ? "cohere" : S.sttGpu ? "cohere" : "nano" };
  if (!S.sttGpu) S.call.stt = "nano";
  S.skipAt = s.routing?.skipAt ?? 85;
  readAgents(s);
  S.perm.mouse = s.permissions?.borrowMouse !== false;
  S.perm.contextSource = s.contextSource === "codex" ? "codex" : "claude";
  const ch = s.character || {};
  S.prof = { name: ch.name || "Albireo", voice: ch.voice || "soft", persona: ch.persona || "polite", note: ch.note || "", size: ch.size || "m", look: ch.look || "gold", reduceMotion: ch.reduceMotion === true };
}
// 保存してあるキー（名前だけ。値も末尾も画面に来ない）
function readSecrets(list) {
  const mine = [...CONNS, ...Object.keys(S.custom)];
  for (const c of mine) {
    const name = PROV[c]?.secret || c, k = keyState(c);
    if (!list.some((x) => x.name === name)) { if (!k.accountIssue) Object.assign(k, blankConn()); }
    else if (k.st === "unset") k.st = "ok";
  }
  const owned = new Set([...CONNS.map((c) => PROV[c].secret), ...Object.keys(S.custom)]);
  S.secrets = list.filter((x) => !owned.has(x.name) && !x.name.startsWith(LOGIN)).map((x) => ({ n: x.name }));
  S.logins = list.filter((x) => x.name.startsWith(LOGIN)).map((x) => ({ site: x.name.slice(LOGIN.length), user: x.user || "", usedAt: x.usedAt || 0 }));
}
// キーごとの週の使用率（B の agent:usage。キーの名前 → 0〜100 か null）。null は出さない
async function readUsage() {
  const u = await api.invoke("agent:usage").catch(() => null);
  if (!u) return;
  S.currentUsage = await api.invoke("agent:usage", { current: true }).catch(() => null);
  const keys = [...CONNS.map((c) => PROV[c].secret), ...Object.keys(S.custom)];
  S.usage = Object.fromEntries(keys.map((k) => [k, u[k] ?? null]));
  if (S.view === "agents" && !S.edit) rerenderList();
  if (S.view === "root") render("root");
}
const CLI_AGENTS = AGENT_IDS.filter((a) => a !== PA);
/** CLI の状態を 1 つ受け取ったら重ね、開いている画面を描き直す */
function mergeCli(info) {
  if (!info) return;
  S.cli = { ...(S.cli || {}), ...info };
  if (S.view === "root") render("root");
  else if (S.view === "agents") { if (S.edit) refreshForm(); else rerenderList(); }
}
/** CLI ごとに別々に受け取り、1 つの CLI が遅くてもほかの表示を待たせない */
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
async function boot() {
  const [settings, env, perms, secrets, , upState] = await Promise.all([
    api.invoke("settings:get").catch(() => null),
    api.invoke("settings:env").catch(() => ({ platform: api.platform, gpu: true })),
    api.invoke("settings:macPerms").catch(() => ({ acc: true, scr: true, mic: true })),
    api.invoke("secrets:list").catch(() => []),
    loadDevices(),
    api.invoke("update:state").catch(() => null),
    api.invoke("voice:profile", undefined).then(onVoiceProfile, () => {}),
  ]);
  up = upState;
  S.os = env.platform === "darwin" ? "mac" : "win";
  S.gpu = !!env.gpu;
  S.sttGpu = env.sttGpu ?? S.gpu;
  S.perm.ax = !!perms.acc; S.perm.screen = !!perms.scr; S.perm.mic = !!perms.mic;
  if (settings) readSettings(settings);
  readSecrets(secrets);
  FAST_BYTES = await loadFast(S.fast, settings?.fast, (deviceChanged) => {
    if (deviceChanged && S.view === "agents" && !S.dk) refreshFast();
    syncFastDl();
    if (S.view === "root" && S.fast.dl.st !== "run") render("root");
  }, (issue) => {
    const k = decisionKey;
    if (k.st === "testing") return;
    Object.assign(k, { st: issue ? "failed" : "ok", accountIssue: issue === "key" ? null : issue });
    if (S.view === "agents" && !S.dk) refreshDk();
    if (S.view === "root") render("root");
  }) || FAST_BYTES;
  setLook(S.prof.look, true);
  render("root", false); setTitle("root", true); backSlot(false, true);
  showSheet();
  q("[data-go]", viewEl("root"))?.focus({ preventScroll: true });
  // CLI の有無とログインは CLI を起こして確かめるので、最初の表示を待たせない（届いたら描き直す）
  loadCliStatuses();
  // 保存してあるキーを裏で確かめ直す（使えなくなったキーを見せる）
  CONNS.filter((c) => keyState(c).st === "ok" && (c !== DK || dkShared()))
    .forEach((c) => testKey(c, true));
  if (S.fast.on && S.fast.way === "or") testKey(DK, true, true);
  readUsage();
  api.on("update:state", onUpdate);
  api.on("voice:profile", onVoiceProfile);
  api.on("agent:fireworksIssue", (issue) => {
    const k = keyState("fw");
    if (k.st === "unset" || k.st === "testing" || (!issue && !k.accountIssue)) return;
    Object.assign(k, { st: issue ? "failed" : "ok", accountIssue: issue, ms: null });
    if (S.view === "agents" && !S.edit) rerenderList();
    if (S.view === "root") render("root");
  });
  api.on("secrets:changed", (list) => {
    readSecrets(list); readUsage();
    if (keyState(DK).st === "unset") Object.assign(decisionKey, blankConn());
    else if (decisionKey.st === "unset") decisionKey.st = "ok";
    if (S.view === "secret" && !S.secForm && !S.delArm && S.secEdit === null) render("secret");
    if (S.view === "root") render("root");
  });
  api.on("settings:changed", (s) => {
    if (!Object.keys(pending).length) base = s;
    applyLanguage(s);
  });
}

// ---------- 画面写しの状態（?state=） ----------
// agents：並び 2 行。agents-one：1 行だけ。agents-edit：1 行目の編集の欄。agents-model：モデルの一覧を開いた形。
// agents-pa：Pleiad Agent · Fireworks の編集の欄。agents-add：足す欄。agents-login：OpenCode を足す欄（未ログイン）。
// agents-split：仕事ごとに分けた形。agents-noclaude：Claude Code が無い PC の既定
// レスポンスを速くする（agents は OFF の既定）：
//   fon（ON・まだ選んでいない）・fdl（この PC・ダウンロード中）・fcpu（対応する GPU が無い PC）・fverify（確かめ中）・fstop（途中で止まった）・
//   fspace（空き容量が足りない）・fok（準備できた・GPU）・fmem（メモリが足りない）・
//   for（OpenRouter・キーの欄を開いた形）・forbad（打ったキーが違う）・forok・forshared（Pleiad Agent · OpenRouter と同じキー）・forstop（利用停止中）・
//   fpa（Pleiad Agent · OpenRouter の編集の欄）・fsplit（仕事を分けていて OFF）。
//   root-forstop・root-fdlstop・root-fsplit は最初の画面の要約
const F_MODS = ["fon", "fdl", "fcpu", "fverify", "fstop", "fspace", "fok", "fmem", "for", "forbad", "forok", "forshared", "forstop", "fpa", "fsplit"];
// update：アップデートの画面（?up= の状態でいちばん上のまとまりが変わる）。update-open：これまでのバージョンの 1 つ（?ver=）を開いた形。
// update-more：過去の版を全部出した形。root の ?fx=hover-row|hover-btn|focus-row|focus-btn：アップデートの行を触った形
// CLI の接続先（モック agent-endpoints）：
//   pairs（Pleiad Agent · Claude Code · Codex を Fireworks で並べた形）・conn（Claude Code の接続先の一覧を開いた形。?fx=hover|focus）・
//   fw（Claude Code で Fireworks を選んだ形）・verify（保存して確かめている）・ok（保存した後の並び）・badkey（打ったキーが違う）・
//   shape（Codex で Responses API の無いカスタムの URL）・limit（Fireworks のキーが上限で、同じキーの行がまとめて飛ぶ）・
//   only（Antigravity：接続先を選べない）・onlydv（Devin）・epmodel（Claude Code · Fireworks のモデルの一覧）・cust（Codex でカスタムを選んだ形）
const EP_MODS = ["pairs", "conn", "fw", "verify", "ok", "badkey", "shape", "limit", "only", "onlydv", "epmodel", "cust"];
const STATES = ["root", "call", "call-nogpu", "call-venone", "call-verec", "call-vedone", "agents", "agents-one", "agents-edit", "agents-model", "agents-pa", "agents-add", "agents-login", "agents-agent", "agents-split", "agents-noclaude", "perm", "perm-mac", "secret", "secret-add", "char", "char-look", "update", "update-open", "update-more",
  ...F_MODS.map((m) => "agents-" + m), ...EP_MODS.map((m) => "agents-" + m), "root-forstop", "root-fdlstop", "root-fsplit", "root-pairs", "root-limit"];
/** CLI の接続先の見本の並び（比べる組：Pleiad Agent · Claude Code · Codex をどれも Fireworks の Nexus で。最後にログインの Claude Code） */
const PAIRS = () => [{ a: PA, c: "fw", m: "" }, { a: "cc", c: "fw", m: "" }, { a: "cx", c: "fw", m: "" }, { a: "cc", m: "claude-opus-5-5" }];
async function presetEp(mod, fx) {
  const el = () => viewEl("agents");
  if (mod === "conn" || mod === "fw" || mod === "verify" || mod === "epmodel") await openEdit(0, { instant: true });
  if (mod === "conn") {
    const b = q('form [data-sel="ac"]', el());
    if (fx === "focus") { b.style.setProperty("--f", "1"); return; }
    if (fx === "hover") { b.style.setProperty("--h", "1"); return; }
    openMenu(b); hlOpt(1);   // Fireworks の上にいる
    return;
  }
  if (["fw", "verify", "epmodel"].includes(mod)) { Object.assign(S.edit.d, { c: "fw", m: "" }); refreshForm(); }
  if (mod === "verify") {
    S.edit.busy = true; const form = refreshForm() && q("form[data-aform]", el());
    qa("input", form).forEach((x) => { x.readOnly = true; });
  }
  if (mod === "epmodel") openMenu(q('form [data-sel="am"]', el()));
  if (mod === "badkey") { await openAdd({ instant: true, d: { a: "cc", c: "or", key: "demo-key" } }); S.edit.err = "key"; refreshForm(); }
  if (mod === "shape") { await openAdd({ instant: true, d: { a: "cx", c: DEMO_CUSTOM, name: S.custom[DEMO_CUSTOM].name, url: S.custom[DEMO_CUSTOM].url } }); S.edit.err = "shape"; refreshForm(); }
  if (mod === "cust") await openAdd({ instant: true, d: { a: "cx", c: CUSTOM } });
  if (mod === "only") await openAdd({ instant: true, d: { a: "ag" } });
  if (mod === "onlydv") await openAdd({ instant: true, d: { a: "dv" } });
  if (mod === "ok") flash(q('.st-li[data-i="0"] .st-cand', el()));
}
async function preset(v) {
  S = fixture();
  up = fixtureUp(UP_STATE || "current");
  upChecking = UP_STATE === "checking";
  const [b, ...rest] = v.split("-");
  const mod = rest.join("-");
  const openVer = ui.params.get("ver") || RELEASES[2]?.version || "";
  if (b === "update" && mod === "open") ntOpen.add(openVer);
  if (b === "update" && mod === "more") ntShown = Infinity;
  if (mod === "nogpu") { S.gpu = false; S.sttGpu = false; S.call.stt = "nano"; }
  if (mod === "mac") { S.os = "mac"; S.sttGpu = false; S.call.stt = "nano"; }
  if (mod === "add" && b === "secret") S.secForm = "key";
  if (mod === "one") S.list = [{ a: "cc", m: "claude-opus-5-5" }];
  if (mod === "noclaude") { S.cli["claude-code"] = { installed: false, installUrl: S.cli["claude-code"].installUrl }; S.list = [{ a: PA, c: "fw", m: "" }]; }
  if (mod === "split") { S.split = true; S.tiers = Object.fromEntries(TABS.map((k) => [k, clone(S.list)])); }
  const dkk = decisionKey, F = S.fast, part = Math.round(FAST_BYTES * .42);
  if (F_MODS.includes(mod) && !["fsplit"].includes(mod)) F.on = true;
  if (["fdl", "fverify", "fstop", "fspace", "fok"].includes(mod)) F.way = "local";
  if (["fmem", "for", "forbad", "forok", "forshared", "forstop", "fpa"].includes(mod)) F.way = "or";
  if (mod === "fcpu") Object.assign(F, { accelerator: "cpu", mem: false });
  if (mod === "fdl") Object.assign(F.dl, { st: "run", got: part });
  if (mod === "fverify") Object.assign(F.dl, { st: "verify", got: FAST_BYTES });
  if (mod === "fstop" || v === "root-fdlstop") Object.assign(F, { on: true, way: "local", dl: { st: "stop", got: part, need: 0 } });
  if (mod === "fspace") Object.assign(F.dl, { st: "space", got: 0, need: 1.2e9 });
  if (mod === "fok") Object.assign(F.dl, { st: "ok", got: FAST_BYTES });
  if (mod === "fmem") F.mem = false;
  if (["forok", "forshared", "fpa"].includes(mod)) Object.assign(dkk, { st: "ok", ms: 380, accountIssue: null });
  if (mod === "forstop") Object.assign(dkk, { st: "failed", ms: null, accountIssue: "billing" });
  if (["forshared", "fpa"].includes(mod)) { Object.assign(keyState(DK), dkk); S.list = [{ a: "cc", m: "claude-opus-5-5" }, { a: PA, c: DK, m: "" }]; S.usage.OPENROUTER_API_KEY = 12; }
  if (mod === "fsplit" || v === "root-fsplit") { S.split = true; S.tiers = Object.fromEntries(TABS.map((k) => [k, clone(S.list)])); }
  // CLI の接続先の見本
  if (["pairs", "limit"].includes(mod)) S.list = PAIRS();
  if (["conn", "fw", "verify", "epmodel"].includes(mod)) S.list = [{ a: "cc", m: "claude-opus-5-5" }, { a: PA, c: "fw", m: "" }];
  if (mod === "ok") { S.list = [{ a: "cc", c: "fw", m: "" }, { a: "cc", m: "claude-opus-5-5" }, { a: PA, c: "fw", m: "" }]; S.conns.fw.ms = 470; }
  if (mod === "limit") S.usage.FIREWORKS_API_KEY = 100;
  setLook(mod === "look" ? "amber" : S.prof.look, true);
  if (mod === "look") S.prof.look = "amber";
  render("root", false); setTitle("root", true); backSlot(false, true);
  if (mod === "venone") S.voice = { registered: false };
  if (b !== "root") await go(b, { instant: true });
  if (mod === "verec") enroll.show("rec", 1);
  if (mod === "vedone") { S.voice = { registered: true, at: new Date(2026, 11, 19).getTime() }; paintVeRow(); enroll.show("done", 3); }
  if (b === "update" && mod === "open") {
    const el = viewEl("update"), row = q(`[data-ver="${openVer}"]`, el);
    if (row) el.scrollTop = Math.max(0, row.offsetTop - ui.num("--sp-6") * 3);
  }
  if (b === "update" && ui.params.get("scroll") === "end") { const el = viewEl("update"); el.scrollTop = el.scrollHeight; }
  // 触った形：ホバーは面の明るさ（--h）、キーの焦点は輪（--f）。行とボタンは別々に明るくなる
  const fx = ui.params.get("fx");
  if (b === "root" && fx) {
    const g = q(".up-nav", viewEl("root")), el = fx.endsWith("btn") ? q(".tail .tbtn", g) : q(".st-row", g);
    el?.style.setProperty(fx.startsWith("focus") ? "--f" : "--h", "1");
  }
  if (b !== "agents") return;
  if (EP_MODS.includes(mod)) { await presetEp(mod, fx); return; }
  if (mod === "edit" || mod === "model") await openEdit(0, { instant: true });
  if (mod === "pa") await openEdit(1, { instant: true });
  if (mod === "add") await openAdd({ instant: true, d: { a: "cx" } });
  if (mod === "login" || mod === "agent") await openAdd({ instant: true, d: { a: "oc" } });
  if (mod === "model") openMenu(q('form [data-sel="am"]', viewEl("agents")));
  if (mod === "agent") openMenu(q('form [data-sel="aa"]', viewEl("agents")));
  if (mod === "fpa") await openEdit(1, { instant: true });
  if (mod === "for" || mod === "forbad" || mod === "fmem") {
    await openDk({ instant: true });
    if (mod === "forbad") { S.dk.err = "key"; refreshDk(); }
  }
  // レスポンスを速くするの状態は、まとまりを見える所まで巻く
  if (F_MODS.includes(mod) && mod !== "fpa") requestAnimationFrame(() => q(S.dk ? "form[data-dkform]" : "[data-fastg]", viewEl("agents"))?.scrollIntoView({ block: "end" }));
}

if (SHOT && STATES.includes(STATE)) preset(STATE);
else boot();
