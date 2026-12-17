// オンボーディングの途中の進み具合。settings.onboarding に保存し、起動し直したら続きから進める。
// 画面（DOM）に依らない純粋な関数だけ。単体の試験は tests/unit/onboarding/progress.test.ts。
export const OB_STEPS = ["agent", "char", "trust"];
// つないだ組は設定の agents の id（例 claude-code@login:・pleiad@openrouter:kimi-k3）。中身は settings.agents から読み戻す
export const OB_AGENT_ID = /^[\w.@:/-]{1,200}$/;
const VOICES = ["soft", "calm", "crisp"];
const LOOKS = ["gold", "plat", "amber"];
const ISSUES = ["billing", "payment", "plan", "ended"];

/** @typedef {{ step: string, seen: string[], agent?: string, stopped?: string, name?: string, voice?: string, look?: string }} Progress */
/** 画面の状態から、設定に書く進み具合を作る。s.agent はつないだ組の id、s.stopped はアカウントが止まっている理由
 * @param {any} s
 * @returns {Progress} */
export function progressFromState(s) {
  const seen = s.seen instanceof Set ? s.seen : new Set(Array.isArray(s.seen) ? s.seen : []);
  /** @type {Progress} */
  const out = {
    step: OB_STEPS.includes(s.step) ? s.step : "agent",
    seen: OB_STEPS.filter((k) => seen.has(k)),
    name: String(s.name ?? "").slice(0, 20),
    voice: s.voice,
    look: s.look,
  };
  if (typeof s.agent === "string" && OB_AGENT_ID.test(s.agent)) {
    out.agent = s.agent;
    if (ISSUES.includes(s.stopped)) out.stopped = s.stopped;
  }
  return out;
}

/** 設定から読んだ値を確かめて整える。壊れていたら null（あいさつから始める）
 * @param {any} raw
 * @returns {Progress | null} */
export function sanitizeProgress(raw) {
  if (!raw || typeof raw !== "object" || !OB_STEPS.includes(raw.step)) return null;
  const agent = typeof raw.agent === "string" && OB_AGENT_ID.test(raw.agent) ? raw.agent : null;
  const stopped = agent && ISSUES.includes(raw.stopped) ? raw.stopped : null;
  const step = raw.step !== "agent" && (!agent || stopped) ? "agent" : raw.step;
  const seen = OB_STEPS.filter((k) => k === "agent" || (Array.isArray(raw.seen) && raw.seen.includes(k)));
  for (const k of OB_STEPS.slice(0, OB_STEPS.indexOf(step) + 1)) if (!seen.includes(k)) seen.push(k);
  seen.sort((a, b) => OB_STEPS.indexOf(a) - OB_STEPS.indexOf(b));
  /** @type {Progress} */
  const out = { step, seen };
  if (agent) out.agent = agent;
  if (stopped) out.stopped = stopped;
  if (typeof raw.name === "string") out.name = raw.name.slice(0, 20);
  if (VOICES.includes(raw.voice)) out.voice = raw.voice;
  if (LOOKS.includes(raw.look)) out.look = raw.look;
  return out;
}

/** 足もとの「次へ」を押せない条件 */
export function nextDisabled({ step, connected, name }) {
  return step === "agent" ? !connected : step === "char" ? !String(name ?? "").trim() : false;
}
