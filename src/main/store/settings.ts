// 設定の保存。置き場：<userData>/settings.json（Windows は %APPDATA%/Albireo/settings.json）。
// 秘密の値はここに入れない（store/secrets.ts）。
import { app } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { API_PROVIDERS, DEFAULT_AGENT, sameEntry, type AgentProfile } from '@shared/agent';
import type { Settings } from '@shared/settings';
import { hasSecret } from './secrets';

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  lang: 'ja',
  theme: 'dark',
  sound: true,
  onboarded: false,
  call: { micOnAtStart: true, stt: 'auto', tts: 'supertonic', speed: 'mid', barge: true },
  agents: [DEFAULT_AGENT],
  routing: { skipAt: 85 },
  contextSource: 'claude',
  permissions: { borrowMouse: true },
  character: { name: 'Albireo', look: 'gold', voice: 'soft', persona: 'polite', note: '', size: 'm', reduceMotion: false },
};

export const settingsPath = (): string => join(app.getPath('userData'), 'settings.json');

let cache: Settings | null = null;

export function loadSettings(path = settingsPath()): Settings {
  if (cache) return cache;
  try {
    if (!existsSync(path)) cache = firstSettings();
    else {
      const read = mergeSettings(DEFAULT_SETTINGS, JSON.parse(readFileSync(path, 'utf8')));
      cache = readOldShape(read);
      // 以前の形を読み替えたら、1 度だけ書き戻す（書けなくても読み替えたものを使う）
      if (cache !== read) try { writeSettings(path, cache); } catch { /* 次の起動でまた読み替える */ }
    }
  } catch {
    cache = firstSettings();
  }
  // fast がまだ保存されていない人だけ、OpenRouter のキーの有無で初めの値を決める（移行専用の処理は置かない）
  if (!cache!.fast) cache!.fast = initialFastSettings();
  return cache!;
}

/** 初めの「レスポンスを速くする」。OpenRouter のキーがあれば ON・OpenRouter、無ければ OFF */
export function initialFastSettings() {
  return hasSecret('OPENROUTER_API_KEY') ? { enabled: true, way: 'openrouter' as const } : { enabled: false };
}

/**
 * v0.1 の保存の形を読む分岐。次の版で消す。変えるものが無ければ同じものを返す。
 * - fireworks（Claude Code ＋ Fireworks）と、鍵を持つ claude-code・codex・opencode は Pleiad Agent（openai-compatible）にする。
 *   組み込みの鍵はその接続先の URL、カスタムの鍵は保存の URL のまま。名前は「Pleiad Agent · 接続先」
 * - 同じ組（sameEntry）は最初の 1 つだけ残し、振り分けの id を残した方へ付け替える
 * - routing.split が無ければ、4 つの並び（軽い・ふつう・重い・PC 操作）が同じかで決める。同じなら分けない（list はその並び）。
 *   違えば分ける（tiers・pc を埋め、list はふつうの段の並び）
 */
export function readOldShape(settings: Settings): Settings {
  let changed = false;
  const converted = settings.agents.map((agent): AgentProfile => {
    const kind = agent.kind as string;
    const keyed = kind === 'fireworks' ||
      (!!agent.secretRef && (kind === 'claude-code' || kind === 'codex' || kind === 'opencode'));
    const provider = agent.secretRef ? API_PROVIDERS[agent.secretRef] : undefined;
    // 組み込みの鍵の Pleiad Agent は、URL をその接続先の口にそろえる（以前の Anthropic の URL など。同じ組を見分けるため）
    if (!keyed && (kind !== 'openai-compatible' || !provider || agent.baseUrl === provider.baseUrl)) return agent;
    changed = true;
    const ref = agent.secretRef ?? (kind === 'fireworks' ? DEFAULT_AGENT.secretRef : undefined);
    const builtin = ref ? API_PROVIDERS[ref] : undefined;
    const baseUrl = builtin?.baseUrl ?? agent.baseUrl;
    const next: AgentProfile = { ...agent, kind: 'openai-compatible', secretRef: ref, baseUrl };
    if (keyed) {
      let host = '';
      try { host = baseUrl ? new URL(baseUrl).host : ''; } catch { /* 読めない URL は名前で */ }
      next.label = 'Pleiad Agent · ' + (builtin?.name ?? (agent.name || host || agent.label));
    }
    return next;
  });
  // 同じ組は最初の 1 つだけ残す。消した id → 残した id
  const agents: AgentProfile[] = [];
  const moved = new Map<string, string>();
  for (const agent of converted) {
    const kept = agents.find(a => sameEntry(a, agent));
    if (kept) { moved.set(agent.id, kept.id); changed = true; } else agents.push(agent);
  }
  const ids = new Set(agents.map(a => a.id));
  const fix = (list?: string[]) => list && [...new Set(list.map(id => moved.get(id) ?? id))].filter(id => ids.has(id));
  let routing = settings.routing;
  if (moved.size) {
    routing = {
      ...routing,
      ...(routing.list && { list: fix(routing.list) }),
      ...(routing.pc && { pc: fix(routing.pc) }),
      ...(routing.tiers && { tiers: { light: fix(routing.tiers.light)!, normal: fix(routing.tiers.normal)!, heavy: fix(routing.tiers.heavy)! } }),
    };
  }
  if (routing.split === undefined) {
    changed = true;
    const tierNames = ['light', 'normal', 'heavy'] as const;
    const tierIds = (n: 1 | 2 | 3) => (routing.tiers?.[tierNames[n - 1]] ?? agents.filter(a => a.level === n).map(a => a.id)).filter(id => ids.has(id));
    // 段ごとの試す順（以前の candidates と同じ：指定の段、その上の段、最後に下の段）
    const order = (level: 1 | 2 | 3) => [...new Set((level === 1 ? [1, 2, 3] as const : level === 2 ? [2, 3, 1] as const : [3, 2, 1] as const).flatMap(tierIds))];
    const pc = (routing.pc ?? agents.filter(a => a.enabled).map(a => a.id)).filter(id => ids.has(id));
    // 比べるのは実際に試す候補（有効なもの）の順
    const enabled = new Set(agents.filter(a => a.enabled).map(a => a.id));
    const lists = [order(1), order(2), order(3), pc].map(list => list.filter(id => enabled.has(id)).join('\n'));
    if (lists.every(list => list === lists[0])) routing = { ...routing, split: false, list: order(1) };
    else routing = { ...routing, split: true, list: order(2), tiers: { light: tierIds(1), normal: tierIds(2), heavy: tierIds(3) }, pc };
  }
  return changed ? { ...settings, agents, routing } : settings;
}

/** 初回（保存が無いとき）の設定。言葉は OS に合わせる（ja なら ja、ほかは en）。保存済みの設定は変えない */
function firstSettings(): Settings {
  const s = structuredClone(DEFAULT_SETTINGS);
  let loc = '';
  try { loc = app.getLocale?.() ?? ''; } catch { /* 起動前・試験では既定のまま */ }
  if (loc) s.lang = loc.toLowerCase().startsWith('ja') ? 'ja' : 'en';
  return s;
}

export function saveSettings(patch: Partial<Settings>, path = settingsPath()): Settings {
  const next = mergeSettings(loadSettings(path), patch);
  writeSettings(path, next);
  cache = next;
  return next;
}

function writeSettings(path: string, settings: Settings): void {
  mkdirSync(dirname(path), { recursive: true });
  // 途中で落ちても壊れないよう、別の名前に書いてから置き換える
  writeFileSync(`${path}.tmp`, JSON.stringify(settings, null, 2));
  renameSync(`${path}.tmp`, path);
}

/** 1 段目の節ごとに重ねる（配列はそのまま置き換え） */
export function mergeSettings(base: Settings, patch: Partial<Settings>): Settings {
  const out: any = structuredClone(base);
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && typeof out[k] === 'object') out[k] = { ...out[k], ...v };
    else if (v !== undefined) out[k] = v;
  }
  return out as Settings;
}

/** 試験用 */
export const resetSettingsCache = (): void => { cache = null; };
