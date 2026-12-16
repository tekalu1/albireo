// オンボーディングと設定で共通の部品（2 か所で別々に作らない）。土台の部品（foundation/setup/）。
// - 接続先の表（PROV）と設定に書く形（PROFILE）
// - 2 文字の印・状態の一言・伏せたキー・状態の行（✓ つながっています 0.38 秒 · ••••••••Q7k2）・使用率の棒・見た目の色の丸
// - アイコン（alert・trash・edit・spin・grip・gauge・paste・external・download）は土台の parts.js の束に上げた
// 見た目は parts.css、言葉は i18n.parts.js（pt.*）。
import { DEFAULT_AGENT, fireworksIssue } from "@shared/agent";

const A = () => window.Albireo;
const t = (k) => A().i18n.t(k);
export const fmt = (k, o = {}) => t(k).replace(/\{(\w+)\}/g, (_, n) => (o[n] ?? ""));
const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

// ---------- アイコン ----------
/** アイコンの束を置く（アイコンは土台の parts.js にまとめた。呼ぶ側を変えないために残す） */
export function addIcons() {
  A().ui.sprite();
}

// ---------- 接続先 ----------
// secret：キーの名前（src/shared/settings.ts の SecretName）。test：確かめに使うモデル（無ければキーだけ）
export const PROV = {
  fw: { mk: "FW", agent: "Claude Code", prov: "Fireworks Ultra-fast", short: "Fireworks", model: "deepseek-v4p1-flash-1214-ultrafast", url: "https://fireworks.ai/account/api-keys", secret: "FIREWORKS_API_KEY", test: DEFAULT_AGENT.model },
  an: { mk: "AN", agent: "Claude Code", prov: "Anthropic", short: "Anthropic", model: "claude-opus-5-5", url: "https://console.anthropic.com/settings/keys", secret: "ANTHROPIC_API_KEY", test: "claude-opus-5-5" },
  or: { mk: "OR", agent: "Claude Code", prov: "OpenRouter", short: "OpenRouter", model: "anthropic/claude-sonnet-5-5", url: "https://openrouter.ai/settings/keys", secret: "OPENROUTER_API_KEY", test: "anthropic/claude-sonnet-5-5" },
  oa: { mk: "OA", agent: "Codex", prov: "OpenAI", short: "OpenAI", model: "", url: "https://platform.openai.com/api-keys", secret: "OPENAI_API_KEY", test: "" },
};
export const CONNS = Object.keys(PROV);
export const PC_MODEL = PROV.fw.model;
export const modelOf = (c) => PROV[c].model || t("pt.model.def");
/** 設定に書く形（AgentProfile）。中身を使うのは B。a はエージェント（cc・cx・oc）、c は接続先 */
const BASE = { an: "https://api.anthropic.com", or: "https://openrouter.ai/api", oa: "https://api.openai.com/v1" };
export const AGENT_NAME = { cc: "Claude Code", cx: "Codex", oc: "OpenCode" };
const KIND = { cc: "claude-code", cx: "codex", oc: "opencode" };
/** エージェントごとに使える接続先（B の src/main/agents/connections.ts：Codex は OpenAI、OpenCode は OpenRouter の鍵だけ） */
export const AGENT_CONNS = { cc: ["fw", "an", "or"], cx: ["oa"], oc: ["or"] };
const ID = { an: "anthropic", or: "openrouter", oa: "openai" };
const SLUG = { cc: "claude-code", cx: "codex", oc: "opencode" };
export function profileOf(a, c) {
  if (c === "fw" && a === "cc") return DEFAULT_AGENT;
  const id = c === "fw" ? `fireworks-${SLUG[a]}` : `${ID[c]}-${SLUG[a]}`;
  return {
    id, kind: c === "fw" ? DEFAULT_AGENT.kind : KIND[a], label: `${AGENT_NAME[a]} · ${PROV[c].prov}`,
    model: c === "fw" ? DEFAULT_AGENT.model : PROV[c].model, baseUrl: c === "fw" ? DEFAULT_AGENT.baseUrl : BASE[c], secretRef: PROV[c].secret, level: 3, enabled: true,
  };
}
/** オンボーディングの組（接続先ごとの既定のエージェント） */
export const PROFILE = { fw: () => profileOf("cc", "fw"), an: () => profileOf("cc", "an"), or: () => profileOf("cc", "or"), oa: () => profileOf("cx", "oa") };
/** 設定に書いた組から（エージェント・接続先）を読み戻す。知らない組は null */
export function pairOf(p) {
  if (!p) return null;
  const c = CONNS.find((k) => PROV[k].secret === p.secretRef);
  if (!c) return null;
  const a = Object.keys(SLUG).find((x) => profileOf(x, c).id === p.id) || { codex: "cx", opencode: "oc" }[p.kind] || (p.kind === "claude-code" || c === "fw" ? "cc" : "cx");
  return { a, c };
}

// ---------- 小さな部品の HTML ----------
/** 2 文字の印。cls：is-use（使う候補）・is-add（足す行） */
export const mark = (c, cls = "") => `<span class="st-mk ${cls}" aria-hidden="true">${esc(PROV[c]?.mk ?? c)}</span>`;
const STAT_ICON = { ok: "check", warn: "alert", danger: "alert", skip: "gauge", busy: "spin" };
/** 状態の一言（s：ok・busy・warn・danger・use・skip） */
export const stat = (s, text) => `<span class="st-stat" data-s="${s}">${STAT_ICON[s] ? A().ui.icon(STAT_ICON[s], "sm") : ""}<span>${esc(text)}</span></span>`;
/** 伏せたキー（••••••••＋末尾 4 文字） */
export const mask = (tail) => `<span class="mask" aria-label="${esc(fmt("pt.mask", { tail }))}">••••••••${esc(tail)}</span>`;
const KEYST = { ok: ["ok", "pt.ok"], testing: ["busy", "pt.testing"], failed: ["danger", "pt.failed"], unset: ["warn", "pt.unset"] };
const sep = '<span class="sep" aria-hidden="true">·</span>';
/** 状態の行：✓ つながっています 0.38 秒 · ••••••••Q7k2。k = { st, ms, tail }、extra は後ろに足す HTML */
export function stl(k, extra = "") {
  const st = k.st || "ok";
  const sec = st === "ok" && k.ms != null ? `<span class="dim">${esc(fmt("pt.sec", { s: (k.ms / 1000).toFixed(2) }))}</span>` : "";
  return `<span class="st-stl">${stat(KEYST[st][0], t(KEYST[st][1]))}${sec}${k.tail && st !== "unset" ? `<span class="tl">${sep}${mask(k.tail)}</span>` : ""}${extra}</span>`;
}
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
/** 回る印（確かめ中） */
export const spin = (svg) => { const ui = A().ui; return svg && !ui.reduce ? ui.animate(svg, { rotate: [0, 360] }, { duration: ui.sec("--dur-shine"), repeat: Infinity, ease: "linear" }) : null; };

// ---------- キーを確かめる（キー → モデルの応答の 2 段）して保存 ----------
/** 通れば { ok:true, ms, tail }、だめなら { ok:false, error:'key'|'model'|'net', stage:0|1 }。onStage(i) は段が進むたび */
export async function verifyKey(c, value, onStage = () => {}) {
  const api = window.albireo, name = PROV[c].secret;
  onStage(0);
  // Fireworks のアカウントが止まっている（402・403・412）：キーは正しいので保存し、issue を付けて返す（所見 1）
  const stopped = async (r, stage) => {
    const issue = fireworksIssue(name, Number(r.detail?.match(/HTTP (\d+)$/)?.[1]));
    if (!issue || r.error === "key") return { ok: false, error: r.error || "net", stage };
    try { await api.invoke("secrets:set", { name, value }); } catch { return { ok: false, error: "net", stage }; }
    return { ok: false, error: r.error || "net", stage, issue, tail: value.length >= 8 ? value.slice(-4) : "" };
  };
  const r1 = await api.invoke("secrets:test", { name, value }).catch(() => ({ ok: false, error: "net" }));
  if (!r1.ok) return stopped(r1, 0);
  let ms = r1.ms;
  if (PROV[c].test) {
    onStage(1);
    const r2 = await api.invoke("secrets:test", { name, value, model: PROV[c].test }).catch(() => ({ ok: false, error: "net" }));
    if (!r2.ok) return stopped(r2, r2.error === "key" ? 0 : 1);
    ms = r2.ms;
  }
  try { await api.invoke("secrets:set", { name, value }); } catch { return { ok: false, error: "net", stage: 1 }; }
  return { ok: true, ms, tail: value.length >= 8 ? value.slice(-4) : "" };
}

/** 保存済みのキーで確かめる（値は送らず main が保存先から読む）。キー → モデルの応答の 2 段。返り値は verifyKey と同じ形（tail は無し） */
export async function verifySaved(c, onStage = () => {}) {
  const api = window.albireo, name = PROV[c].secret;
  onStage(0);
  const r1 = await api.invoke("secrets:test", { name }).catch(() => ({ ok: false, error: "net" }));
  if (!r1.ok) return { ok: false, error: r1.error || "net", stage: 0 };
  if (!PROV[c].test) return { ok: true, ms: r1.ms };
  onStage(1);
  const r2 = await api.invoke("secrets:test", { name, model: PROV[c].test }).catch(() => ({ ok: false, error: "net" }));
  if (!r2.ok) return { ok: false, error: r2.error || "net", stage: r2.error === "key" ? 0 : 1 };
  return { ok: true, ms: r2.ms };
}
/** 足すときのキーの欄の 1 行：保存済みのキーを使う（••••••••Q7k2） */
// 明暗・言葉の切り替え（設定の窓の見出しの右・オンボーディングのあいさつの右上）。
// 押すとこの窓にすぐ当て、save で settings:set に書く（main が settings:changed で全部の窓に配る）
export const prefs = () => `<span class="pt-prefs"><button class="ui-btn pt-th" type="button" data-size="sm" data-tip data-tip-side="bottom"></button>`
  + `<span class="ui-seg pt-lg" role="group" data-i18n-label="pt.lang"><button type="button" data-v="ja" data-i18n="pt.lang.ja"></button><button type="button" data-v="en" data-i18n="pt.lang.en"></button></span></span>`;
export function wirePrefs(el, save) {
  const { ui, i18n: I } = A(), root = document.documentElement;
  const th = el.querySelector(".pt-th"), lg = el.querySelector(".pt-lg");
  const light = () => root.dataset.theme === "light";
  lg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === I.lang)));
  ui.mount(el);
  const seg = ui.segmented(lg, (v) => { if (v === I.lang) return; I.setLang(v); save({ lang: v }); });
  const sync = (anim) => {
    const ic = light() ? "moon" : "sun";
    if (th.dataset.icon !== ic) { th.dataset.icon = ic; if (anim) ui.swapIcon(th, ic); else { th.__albIcon = ""; ui.mount(el); } }
    th.setAttribute("aria-label", I.t(light() ? "pt.theme.dark" : "pt.theme.light"));
    seg.pick(I.lang, true);
  };
  th.addEventListener("click", () => { const t = light() ? "dark" : "light"; ui.setTheme(t); sync(true); save({ theme: t }); });
  new MutationObserver(() => sync(true)).observe(root, { attributes: true, attributeFilter: ["data-theme", "lang"] });
  sync(false);
}
export const savedKey = (tail) => `<span class="st-saved">${A().ui.icon("key", "sm")}<span>${esc(A().i18n.t("pt.key.saved"))}</span>${mask(tail)}</span>`;

/** 設定の lang・theme を画面に当てる */
export function applyTheme(s) {
  if (!s) return;
  const I = A().i18n;
  if (s.lang && s.lang !== I.lang) I.setLang(s.lang);
  const theme = s.theme === "system" ? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : s.theme;
  if (theme && document.documentElement.dataset.theme !== theme) document.documentElement.dataset.theme = theme;
}
