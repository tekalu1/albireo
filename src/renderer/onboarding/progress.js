// オンボーディングの途中の進み具合。settings.onboarding に保存し、起動し直したら続きから進める。
// 画面（DOM）に依らない純粋な関数だけ。単体の試験は tests/unit/onboarding/progress.test.ts。
export const OB_STEPS = ["agent", "char", "trust"];
export const OB_AGENTS = ["fw", "an", "or", "oa", "oc"];
const VOICES = ["soft", "calm", "crisp"];
const LOOKS = ["gold", "plat", "amber"];
const ISSUES = ["billing", "payment", "plan"];

/** @typedef {{ step: string, seen: string[], agents: string[], name?: string, voice?: string, look?: string, first?: 'done'|'stopped', issue?: 'billing'|'payment'|'plan' }} Progress */
/** 画面の状態から、設定に書く進み具合を作る
 * @param {any} s
 * @returns {Progress} */
export function progressFromState(s) {
  const seen = s.seen instanceof Set ? s.seen : new Set(Array.isArray(s.seen) ? s.seen : []);
  /** @type {Progress} */
  const out = {
    step: OB_STEPS.includes(s.step) ? s.step : "agent",
    seen: OB_STEPS.filter((k) => seen.has(k)),
    agents: OB_AGENTS.filter((p) => s.agents?.includes(p)),
    name: String(s.name ?? "").slice(0, 20),
    voice: s.voice,
    look: s.look,
  };
  if (s.first?.st === "done" || s.first?.st === "stopped") {
    out.first = s.first.st;
    if (s.first.st === "stopped" && ISSUES.includes(s.first.issue)) out.issue = s.first.issue;
  }
  return out;
}

/** 設定から読んだ値を確かめて整える。壊れていたら null（あいさつから始める）
 * @param {any} raw
 * @returns {Progress | null} */
export function sanitizeProgress(raw) {
  if (!raw || typeof raw !== "object" || !OB_STEPS.includes(raw.step)) return null;
  const agents = OB_AGENTS.filter((p) => Array.isArray(raw.agents) && raw.agents.includes(p));
  const first = raw.first === "done" || raw.first === "stopped" ? raw.first : undefined;
  if (first && !agents.includes("fw")) agents.unshift("fw");
  const connected = first === "done" || agents.some((p) => p !== "fw");
  const step = raw.step !== "agent" && !connected ? "agent" : raw.step;
  const seen = OB_STEPS.filter((k) => k === "agent" || (Array.isArray(raw.seen) && raw.seen.includes(k)));
  for (const k of OB_STEPS.slice(0, OB_STEPS.indexOf(step) + 1)) if (!seen.includes(k)) seen.push(k);
  seen.sort((a, b) => OB_STEPS.indexOf(a) - OB_STEPS.indexOf(b));
  /** @type {Progress} */
  const out = { step, seen, agents };
  if (first) {
    out.first = first;
    if (first === "stopped" && ISSUES.includes(raw.issue)) out.issue = raw.issue;
  }
  if (typeof raw.name === "string") out.name = raw.name.slice(0, 20);
  if (VOICES.includes(raw.voice)) out.voice = raw.voice;
  if (LOOKS.includes(raw.look)) out.look = raw.look;
  return out;
}

/** 足もとの「次へ」を押せない条件 */
export function nextDisabled({ step, connected, name }) {
  return step === "agent" ? !connected : step === "char" ? !String(name ?? "").trim() : false;
}

/** キーの欄の下に出す一言（鍵が空で次へを押したとき） */
export function showKeyHint({ needKey, busy, hasValue, connected }) {
  return !!needKey && !busy && !hasValue && !connected;
}

/** 「エージェントを足す」の行。鍵の有無や試した結果に関係なく、足せる組が残っていれば出す */
export function addRowVisible({ addOpen, leftCount }) {
  return !addOpen && leftCount > 0;
}
