// オンボーディングと設定で共通の部品（2 か所で別々に作らない）。土台の部品（foundation/setup/）。
// - エージェントの表（AGENT_NAME。最後に Pleiad Agent）と Pleiad Agent の接続先の表（PROV）と設定に書く形（profileOf / entryOf）
// - 各社のアイコン（brand.js）・状態の一言・状態の行（✓ ログイン中 · メール ／ ✓ つながっています 0.38 秒）・使用率の棒・見た目の色の丸
// - キーの末尾は、どこにも出さない
// 見た目は parts.css、言葉は i18n.parts.js（pt.*）。
import { DEFAULT_AGENT, modelLabel, shapeOf } from "@shared/agent";
import { brandIcon, brandOf } from "./brand.js";

const A = () => window.Albireo;
const t = (k) => A().i18n.t(k);
export const platformKey = (key, mac) => (mac ? `${key}.mac` : key);
export const fmt = (k, o = {}) => t(k).replace(/\{(\w+)\}/g, (_, n) => (o[n] ?? ""));
const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

// ---------- アイコン ----------
/** アイコンの束を置く（アイコンは土台の parts.js にまとめた。呼ぶ側を変えないために残す） */
export function addIcons() {
  A().ui.sprite();
}
export { brandIcon, brandOf };

// ---------- エージェント ----------
// cc・cx・oc・ag・dv・cp・gk は CLI のエージェントで、その PC のログインをそのまま使う。
// pa（Pleiad Agent）だけが API のキーで動き、接続先（PROV）を選ぶ。並びは Pleiad のエージェントの並びと同じ（Pleiad Agent が最後）
export const AGENT_NAME = { cc: "Claude Code", cx: "Codex", oc: "OpenCode", ag: "Antigravity", dv: "Devin", cp: "Copilot CLI", gk: "Grok", pa: "Pleiad Agent" };
export const AGENT_IDS = Object.keys(AGENT_NAME);
export const PA = "pa";
/** 設定に書く種類（AgentProfile.kind） */
export const AGENT_KIND = { cc: "claude-code", cx: "codex", oc: "opencode", ag: "antigravity", dv: "devin", cp: "copilot", gk: "grok", pa: "openai-compatible" };
export const KIND_AGENT = Object.fromEntries(Object.entries(AGENT_KIND).map(([a, k]) => [k, a]));
/** エージェントのアイコン（各社のロゴ。Pleiad Agent は Pleiad の印） */
export const AGENT_ICON = { cc: "claude", cx: "openai", oc: "opencode", ag: "antigravity", dv: "devin", cp: "copilot", gk: "grok", pa: "pleiad" };

// ---------- Pleiad Agent の接続先 ----------
// secret：キーの名前（src/shared/settings.ts の SecretName）。base：接続先の URL（OpenAI 互換）。
// test：キーを確かめるときのモデル（モデルを選んでいればそのモデル。空ならキーだけ）。url：キーを作るページ
export const PROV = {
  fw: { icon: "fireworks", name: "Fireworks", url: "https://fireworks.ai/account/api-keys", secret: "FIREWORKS_API_KEY", base: DEFAULT_AGENT.baseUrl, test: DEFAULT_AGENT.model },
  or: { icon: "openrouter", name: "OpenRouter", url: "https://openrouter.ai/settings/keys", secret: "OPENROUTER_API_KEY", base: "https://openrouter.ai/api/v1", test: "anthropic/claude-sonnet-5-5" },
  oa: { icon: "openai", name: "OpenAI", url: "https://platform.openai.com/api-keys", secret: "OPENAI_API_KEY", base: "https://api.openai.com/v1", test: "" },
  an: { icon: "claude", name: "Anthropic", url: "https://console.anthropic.com/settings/keys", secret: "ANTHROPIC_API_KEY", base: "https://api.anthropic.com/v1", test: "claude-opus-5-5" },
};
/** 選ぶ欄の並び（cu はカスタム。OpenAI 互換の URL） */
export const CONNS = ["fw", "or", "oa", "an"];
export const CUSTOM = "cu";
export const isCustomConn = (c) => !!c && !PROV[c];
const SECRET_CONN = Object.fromEntries(CONNS.map((c) => [PROV[c].secret, c]));
/** 接続先の名前。カスタムは customMap[c].name（無ければ「カスタム」） */
export const connName = (c, customMap) => PROV[c]?.name || customMap?.[c]?.name || t("pt.conn.custom");
export const connIcon = (c) => PROV[c]?.icon || "custom";

// ---------- CLI のエージェントの接続先（ログイン（既定）か、キーの接続先） ----------
// キーは Pleiad Agent と同じ（同じ接続先は同じキー）。並べるのは、そのエージェントの API の形で話せる接続先だけ。
// Fireworks（Nexus）は Messages・Responses・Chat Completions のどれでも通る（2026-12-20 の実測）ので、選べる CLI すべてに出す
/** 接続先を選べない CLI と、その理由（pt.*） */
export const LOGIN_ONLY = { ag: "pt.ep.only.ag", dv: "pt.ep.only.dv" };
/** エージェントごとの接続先の並び（cu を除く。カスタムは最後に足す） */
export const AGENT_CONNS = Object.fromEntries(AGENT_IDS.filter((a) => !LOGIN_ONLY[a]).map((a) =>
  [a, CONNS.filter((c) => a === PA || shapeOf({ kind: AGENT_KIND[a], secretRef: PROV[c].secret }))]));
/** カスタムの URL の形（選ぶ欄の 2 行目・形が合わないときの言葉） */
export const AGENT_API = { cc: "pt.api.messages", cx: "pt.api.responses", oc: "pt.api.chat", gk: "pt.api.chat", cp: "pt.api.chat", pa: "pt.api.chat" };
/** キーの接続先で動く組か（Pleiad Agent はいつも。CLI は c があるとき） */
export const viaConn = (e) => e.a === PA || !!e.c;
export const canConn = (a) => a === PA || !!AGENT_CONNS[a];

// ---------- 並びの 1 行（エージェント・接続先・モデルの組）と、設定に書く形 ----------
// 画面の 1 行は { a, c, m }。a はエージェント、c はキーの接続先（fw・or・oa・an か、カスタムの鍵の名前）、m は保存したモデル（空は既定のモデル）
const SLUG = { cc: "claude-code", cx: "codex", oc: "opencode", ag: "antigravity", dv: "devin", cp: "copilot", gk: "grok", pa: "pleiad" };
const CONN_ID = { fw: "fireworks", or: "openrouter", oa: "openai", an: "anthropic" };
/** 同じ組（エージェント・接続先・モデル）を同じ id にする（Pleiad の backend@接続先:model の形） */
export const idOf = (e) => {
  if (e.a === PA && e.c === "fw" && !e.m) return DEFAULT_AGENT.id;
  return `${SLUG[e.a]}@${viaConn(e) ? (CONN_ID[e.c] || e.c) : "login"}:${e.m || ""}`;
};
/** 行の名前（キーの接続先で動く組は「エージェント · 接続先」。ログインはエージェントの名前だけ） */
export const entryName = (e, customMap) => (viaConn(e) ? fmt("pt.ep.with", { agent: AGENT_NAME[e.a], conn: connName(e.c, customMap) }) : AGENT_NAME[e.a]);
/** 同じ組か（ログインと接続先は別の組） */
export const sameEntry = (x, y) => x.a === y.a && (x.c || "") === (y.c || "") && (x.m || "") === (y.m || "");

/** 設定に書く形（AgentProfile）。customMap はカスタムの接続先（鍵の名前 → { name, url }）。
 * CLI の接続先は baseUrl・secretRef を持つ（Claude Code の用途ごとのモデルは、すべて model の 1 つ） */
export function profileOf(e, customMap) {
  if (!viaConn(e)) return { id: idOf(e), kind: AGENT_KIND[e.a], label: AGENT_NAME[e.a], model: e.m || "", level: 1, enabled: true };
  if (e.a === PA && e.c === "fw" && !e.m) return { ...DEFAULT_AGENT };
  const P = PROV[e.c], kind = AGENT_KIND[e.a];
  if (P) return { id: idOf(e), kind, label: entryName(e, customMap), model: e.m || "", baseUrl: P.base, secretRef: P.secret, level: 1, enabled: true };
  const info = customMap?.[e.c] ?? {};
  return {
    id: idOf(e), kind, label: entryName(e, customMap), name: info.name || t("pt.conn.custom"),
    model: e.m || "", baseUrl: info.url || "", secretRef: e.c, level: 1, enabled: true,
  };
}
/** 設定に書いた組から、画面の 1 行（{ id, a, c, m }）を読み戻す。知らない組は null */
export function entryOf(p) {
  if (!p) return null;
  const a = KIND_AGENT[p.kind];
  if (!a) return null;
  const c = SECRET_CONN[p.secretRef] || (p.secretRef && p.baseUrl ? p.secretRef : null);
  if (a !== PA && !c) return { id: p.id, a, m: p.model || "" };
  if (!c) return null;
  return { id: p.id, a, c, m: modelLabel(p) == null ? "" : p.model };
}
/** 保存したモデルを画面に出す名前（既定のモデルは null） */
export const modelText = (e) => (e.m ? modelLabel({ kind: AGENT_KIND[e.a], model: e.m, secretRef: viaConn(e) ? PROV[e.c]?.secret || e.c : undefined }) : null);

// ---------- 小さな部品の HTML ----------
/** 接続先のアイコン付きの印。cls：is-use（使う候補）・is-add（足す行） */
export const mark = (c, cls = "") => `<span class="st-mk ${cls}" aria-hidden="true">${brandIcon(connIcon(c))}</span>`;
/** エージェントのアイコン付きの印 */
export const agentMark = (a, cls = "") => `<span class="st-mk ${cls}" aria-hidden="true">${brandIcon(AGENT_ICON[a] ?? "custom")}</span>`;
const STAT_ICON = { ok: "check", warn: "alert", danger: "alert", skip: "gauge", busy: "spin" };
/** 状態の一言（s：ok・busy・warn・danger・use・skip） */
export const stat = (s, text) => `<span class="st-stat" data-s="${s}">${STAT_ICON[s] ? A().ui.icon(STAT_ICON[s], "sm") : ""}<span>${esc(text)}</span></span>`;
const sep = '<span class="sep" aria-hidden="true">·</span>';

// ---------- ログインの状態（CLI のエージェント。Pleiad と同じ言葉） ----------
/** CLI の状態（agent:cli の 1 つ）から：on・out・expired・pending・missing・unknown。checking は読んでいる間（届く前・［状態を確認］） */
export function cliState(info, pending = "") {
  if (pending === "login") return "pending";
  if (pending === "check" || info === undefined) return "checking";
  if (!info) return "unknown";
  if (!info.installed) return "missing";
  const l = info.login;
  if (!l || l.unconfirmed) return "unknown";
  if (l.loggedIn) return "on";
  return l.expired ? "expired" : "out";
}
const CLI_STAT = { on: ["ok", "pt.st.on"], out: ["warn", "pt.st.out"], expired: ["warn", "pt.st.expired.long"], pending: ["busy", "pt.st.pending"], missing: ["warn", "pt.st.missing"], unknown: ["warn", "pt.st.unknown"], checking: ["busy", "pt.testing"] };
const CLI_WORD = { on: "pt.st.on", out: "pt.st.out", expired: "pt.st.expired", pending: "pt.st.pending", missing: "pt.st.missing", unknown: "pt.st.unknown", checking: "pt.testing" };
/** 選ぶ欄の 1 語（ログイン中・未ログイン …） */
export const cliWord = (st) => t(CLI_WORD[st]);
/** 状態の行：✓ ログイン中 · you@example.com ／ ! 未ログイン …。extra は後ろに足す HTML（ボタン） */
export function cliLine(st, account, extra = "") {
  const [s, k] = CLI_STAT[st];
  return `<span class="st-stl">${stat(s, t(k))}${st === "on" && account ? `${sep}<span class="dim">${esc(account)}</span>` : ""}${extra}</span>`;
}
/** 要るときだけのボタン（［ログイン］［ログインし直す］［やめる］［インストール］［状態を確認］）。a はエージェント */
export function cliBtn(st, a) {
  const B = { out: ["pt.btn.signIn", "login", "solid"], expired: ["pt.btn.signInAgain", "login", "solid"], pending: ["pt.btn.cancelLogin", "cancel", ""], missing: ["pt.btn.install", "install", "solid"], unknown: ["pt.btn.check", "check", ""] }[st];
  return B ? `<button class="ui-btn st-tbtn" type="button" data-variant="${B[2] || ""}" data-cli="${B[1]}" data-a="${a}">${esc(t(B[0]))}</button>` : "";
}

// ---------- キーの接続先の状態（Pleiad Agent） ----------
/** アカウントの停止の一言（プランが終わった ended だけは、終わったと言う） */
export const stoppedText = (issue, name = "") => fmt(issue === "ended" ? "pt.conn.ended" : "pt.conn.stopped", { prov: name });
/** 状態の行：✓ つながっています 0.38 秒 ／ キーが未設定 ／ 確かめています ／ 利用停止中。キーの末尾は出さない。k = { st, ms, issue } */
export function keyLine(k, name = "") {
  const st = k?.st || "unset";
  if (st === "stopped") return `<span class="st-stl">${stat("danger", stoppedText(k.issue, name))}</span>`;
  if (st === "unset") return `<span class="st-stl">${stat("warn", t("pt.conn.unset.sub"))}</span>`;
  if (st === "testing") return `<span class="st-stl">${stat("busy", t("pt.testing"))}</span>`;
  if (st === "failed") return `<span class="st-stl">${stat("danger", t("pt.failed"))}</span>`;
  const sec = k.ms != null ? `<span class="dim">${esc(fmt("pt.sec", { s: (k.ms / 1000).toFixed(2) }))}</span>` : "";
  return `<span class="st-stl">${stat("ok", t("pt.ok"))}${sec}</span>`;
}
/** 伏せたキー（末尾は出さない。保存済みであることだけ） */
export const mask = () => `<span class="mask" aria-label="${esc(t("pt.mask"))}">••••••••</span>`;
/** カスタムの接続先の URL のホスト */
export const hostOf = (url) => { try { return new URL(url).host; } catch { return url || ""; } };
/** 使用率の棒（v：使用率 0〜100、at：飛ばす使用率） */
export const useBar = (v, at) => `<span class="st-use${v >= at ? " is-over" : ""}" style="--v:${v / 100};--t:${at / 100}" aria-hidden="true"><i></i><b></b></span>`;
export const LOOKS = ["gold", "plat", "amber"];
/** 見た目の色の丸。lg：オンボーディングの大きい丸 */
export const looks = (cur, { lg = false, label = "" } = {}) =>
  `<span class="st-looks${lg ? " is-lg" : ""}" role="radiogroup"${label ? ` aria-label="${esc(label)}"` : ""}>${LOOKS.map((v) =>
    `<button class="st-look" type="button" role="radio" data-look-v="${v}" data-press data-press-scale="--press-chip" aria-checked="${v === cur}" tabindex="${v === cur ? 0 : -1}"><span class="sw" data-look="${v}" aria-hidden="true"></span><span>${esc(t("pt.look." + v))}</span></button>`).join("")}</span>`;
/** 色の丸の選び方（押す・矢印）。pick(v) で選んだ値を返す */
export function wireLooks(group, pick) {
  const bs = [...group.querySelectorAll(".st-look")];
  const set = (b) => {
    if (b.getAttribute("aria-checked") === "true") return;
    bs.forEach((x) => { const on = x === b; x.setAttribute("aria-checked", String(on)); x.tabIndex = on ? 0 : -1; });
    A().ui.bulge(b.querySelector(".sw"), 1.15);
    pick(b.dataset.lookV);
  };
  bs.forEach((b) => b.addEventListener("click", () => set(b)));
  group.addEventListener("keydown", (e) => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return;
    e.preventDefault();
    const n = bs[(bs.indexOf(document.activeElement) + d + bs.length) % bs.length];
    n.focus(); set(n);
  });
  return { set: (v) => bs.forEach((x) => { const on = x.dataset.lookV === v; x.setAttribute("aria-checked", String(on)); x.tabIndex = on ? 0 : -1; }) };
}
/** 回る印（確かめ中・ログインを待っている） */
export const spin = (svg) => { const ui = A().ui; return svg && !ui.reduce ? ui.animate(svg, { rotate: [0, 360] }, { duration: ui.sec("--dur-shine"), repeat: Infinity, ease: "linear" }) : null; };

// ---------- キーを確かめる（キー → モデルの応答の 2 段）して保存 ----------
/** 通れば { ok:true, ms }、だめなら { ok:false, error:'key'|'model'|'net'|'save', stage:0|1 }。save は鍵は通ったが保存できなかった。model は選んだモデル（空なら接続先の確かめ用のモデル） */
export async function verifyKey(c, value, model = "", onStage = () => {}) {
  const api = window.albireo, name = PROV[c].secret, test = model || PROV[c].test;
  onStage(0);
  // アカウントが止まっている（402・403・412。main が応答の本文から決めた issue）：キーは正しいので保存し、issue を付けて返す。
  // モデルを断られただけ（param: model）のときは issue が無く、停止とは言わない
  const stopped = async (r, stage) => {
    const issue = r.issue;
    if (!issue || r.error === "key") return { ok: false, error: r.error || "net", stage };
    try { await api.invoke("secrets:set", { name, value }); } catch { return { ok: false, error: "save", stage }; }
    return { ok: false, error: r.error || "net", stage, issue };
  };
  const r1 = await api.invoke("secrets:test", { name, value }).catch(() => ({ ok: false, error: "net" }));
  if (!r1.ok) return stopped(r1, 0);
  let ms = r1.ms;
  if (test) {
    onStage(1);
    const r2 = await api.invoke("secrets:test", { name, value, model: test }).catch(() => ({ ok: false, error: "net" }));
    if (!r2.ok) return stopped(r2, r2.error === "key" ? 0 : 1);
    ms = r2.ms;
  }
  try { await api.invoke("secrets:set", { name, value }); } catch { return { ok: false, error: "save", stage: 1 }; }
  return { ok: true, ms };
}

/** 保存済みのキーで確かめる（値は送らず main が保存先から読む）。キー → モデルの応答の 2 段。返り値は verifyKey と同じ形 */
export async function verifySaved(c, model = "", onStage = () => {}) {
  const api = window.albireo, name = PROV[c].secret, test = model || PROV[c].test;
  onStage(0);
  const r1 = await api.invoke("secrets:test", { name }).catch(() => ({ ok: false, error: "net" }));
  if (!r1.ok) return { ok: false, error: r1.error || "net", stage: 0, detail: r1.detail, issue: r1.issue };
  if (!test) return { ok: true, ms: r1.ms };
  onStage(1);
  const r2 = await api.invoke("secrets:test", { name, model: test }).catch(() => ({ ok: false, error: "net" }));
  if (!r2.ok) return { ok: false, error: r2.error || "net", stage: r2.error === "key" ? 0 : 1, detail: r2.detail, issue: r2.issue };
  return { ok: true, ms: r2.ms };
}
/** 保存前・保存済みの候補（カスタムの接続先・ログインのエージェント）を、本体の接続試験で確かめる */
export async function testAgent(agent, value) {
  const api = window.albireo;
  const r = await api.invoke("agent:test", { agent, ...(value ? { value } : {}) }).catch(() => ({ ok: false, error: "net" }));
  return { ok: !!r.ok, ms: r.ms, error: r.error || "net", message: r.message };
}

// CLI の接続先は、その CLI で応答を確かめてからキーを保存する。
export async function verifyCli(e, customMap, value) {
  const result = await testAgent(profileOf(e, customMap), value || undefined);
  if (result.ok && value) {
    try { await window.albireo.invoke("secrets:set", { name: PROV[e.c].secret, value }); }
    catch { return { ok: false, error: "save" }; }
  }
  return result;
}

// ---------- モデルの一覧（選ぶ欄） ----------
// 一覧は組（エージェント・接続先）ごとに、窓を開いている間だけ持つ。読めないときは null（ID を打つ）
const modelCache = new Map();
const modelKey = (e) => `${e.a}|${viaConn(e) ? e.c : ""}`;
/** すぐ使える一覧（まだ読んでいなければ undefined） */
export const cachedModels = (e) => modelCache.get(modelKey(e));
/** 一覧を読む。value は保存前の鍵 */
export async function loadModels(e, customMap, value) {
  const k = modelKey(e);
  if (!value && modelCache.has(k)) return modelCache.get(k);
  const agent = profileOf({ ...e, m: "" }, customMap);
  const r = await window.albireo.invoke("agent:models", { agent, ...(value ? { value } : {}) }).catch(() => ({ models: null }));
  const list = Array.isArray(r?.models) && r.models.length ? r.models : null;
  modelCache.set(k, list);
  return list;
}
export const forgetModels = (e) => (e ? modelCache.delete(modelKey(e)) : modelCache.clear());

// ---------- ログイン（Pleiad の［ログイン］） ----------
/** ログインを始め、済むまで待つ。{ ok, error } */
export const startLogin = (a) => window.albireo.invoke("agent:login", { kind: AGENT_KIND[a] }).catch(() => ({ ok: false, error: "failed" }));
export const cancelLogin = (a) => window.albireo.invoke("agent:login", { kind: AGENT_KIND[a], cancel: true }).catch(() => ({ ok: false }));

// 言葉の切り替え（設定の窓の見出しの右・オンボーディングのあいさつの右上）。
// 押すとこの窓にすぐ当て、save で settings:set に書く（main が settings:changed で全部の窓に配る）
export const prefs = () => `<span class="pt-prefs">`
  + `<span class="ui-seg pt-lg" role="group" data-i18n-label="pt.lang"><button type="button" data-v="ja" data-i18n="pt.lang.ja"></button><button type="button" data-v="en" data-i18n="pt.lang.en"></button></span></span>`;
export function wirePrefs(el, save) {
  const { ui, i18n: I } = A(), root = document.documentElement;
  const lg = el.querySelector(".pt-lg");
  lg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === I.lang)));
  ui.mount(el);
  const seg = ui.segmented(lg, (v) => { if (v === I.lang) return; I.setLang(v); save({ lang: v }); });
  const sync = () => seg.pick(I.lang, true);
  new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ["lang"] });
  sync();
}

/** 設定の lang を画面に当てる */
export function applyLanguage(s) {
  if (!s) return;
  const I = A().i18n;
  if (s.lang && s.lang !== I.lang) I.setLang(s.lang);
}
