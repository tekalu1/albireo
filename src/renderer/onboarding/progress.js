// オンボーディングの途中の進み具合。settings.onboarding に保存し、起動し直したら続きから進める。
// 画面（DOM）に依らない純粋な関数だけ。単体の試験は tests/unit/onboarding/progress.test.ts。
export const OB_STEPS = ["agent", "char", "trust"];
// つながった組の鍵は「エージェント:接続先」（例 cc:an・cx:CUSTOM_AB12_API_KEY）。旧い形（fw・an・or・oa・oc）も読める
export const OB_AGENT_KEY = /^(?:cc|cx|oc|ag|dv|gk):(?:[a-z]+|CUSTOM_[A-Z0-9]+_API_KEY)$/;
const LEGACY = { fw: "cc:fw", an: "cc:an", or: "cc:or", oa: "cx:oa", oc: "oc:or" };
const VOICES = ["soft", "calm", "crisp"];
const LOOKS = ["gold", "plat", "amber"];
const ISSUES = ["billing", "payment", "plan"];
const norm = (k) => LEGACY[k] || k;

/** @typedef {{ step: string, seen: string[], agents: string[], stopped?: Record<string, string>, name?: string, voice?: string, look?: string }} Progress */
/** 画面の状態から、設定に書く進み具合を作る
 * @param {any} s
 * @returns {Progress} */
export function progressFromState(s) {
  const seen = s.seen instanceof Set ? s.seen : new Set(Array.isArray(s.seen) ? s.seen : []);
  const entries = Array.isArray(s.entries) ? s.entries : [];
  const agents = [...new Set(entries.map((e) => `${e.a}:${e.c}`).filter((k) => OB_AGENT_KEY.test(k)))];
  /** @type {Record<string, string>} */
  const stopped = {};
  for (const e of entries) {
    const k = `${e.a}:${e.c}`;
    if (e.st === "stopped" && OB_AGENT_KEY.test(k) && ISSUES.includes(e.issue)) stopped[k] = e.issue;
  }
  // 旧い形の状態（entries が無く first だけがある）
  if (!entries.length && (s.first?.st === "done" || s.first?.st === "stopped")) {
    if (!agents.includes("cc:fw")) agents.unshift("cc:fw");
    if (s.first.st === "stopped" && ISSUES.includes(s.first.issue)) stopped["cc:fw"] = s.first.issue;
  }
  /** @type {Progress} */
  const out = {
    step: OB_STEPS.includes(s.step) ? s.step : "agent",
    seen: OB_STEPS.filter((k) => seen.has(k)),
    agents,
    name: String(s.name ?? "").slice(0, 20),
    voice: s.voice,
    look: s.look,
  };
  if (Object.keys(stopped).length) out.stopped = stopped;
  return out;
}

/** 設定から読んだ値を確かめて整える。壊れていたら null（あいさつから始める）
 * @param {any} raw
 * @returns {Progress | null} */
export function sanitizeProgress(raw) {
  if (!raw || typeof raw !== "object" || !OB_STEPS.includes(raw.step)) return null;
  let agents = Array.isArray(raw.agents) ? [...new Set(raw.agents.map(norm).filter((k) => OB_AGENT_KEY.test(k)))] : [];
  /** @type {Record<string, string>} */
  const stopped = {};
  if (raw.stopped && typeof raw.stopped === "object") {
    for (const [k0, v] of Object.entries(raw.stopped)) {
      const k = norm(k0);
      if (agents.includes(k) && ISSUES.includes(v)) stopped[k] = v;
    }
  }
  // 旧い形（first・issue）を読み戻す
  if ((raw.first === "done" || raw.first === "stopped") && !agents.includes("cc:fw")) agents.unshift("cc:fw");
  if (raw.first === "stopped" && agents.includes("cc:fw") && ISSUES.includes(raw.issue)) stopped["cc:fw"] = raw.issue;
  const connected = agents.some((k) => !stopped[k]);
  const step = raw.step !== "agent" && !connected ? "agent" : raw.step;
  const seen = OB_STEPS.filter((k) => k === "agent" || (Array.isArray(raw.seen) && raw.seen.includes(k)));
  for (const k of OB_STEPS.slice(0, OB_STEPS.indexOf(step) + 1)) if (!seen.includes(k)) seen.push(k);
  seen.sort((a, b) => OB_STEPS.indexOf(a) - OB_STEPS.indexOf(b));
  /** @type {Progress} */
  const out = { step, seen, agents };
  if (Object.keys(stopped).length) out.stopped = stopped;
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
