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
  if (!existsSync(path)) cache = firstSettings();
  else {
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(path, 'utf8')); } catch { raw = undefined; }
    if (!isRecord(raw)) {
      // 読めないファイルは初期値で上書きせず、壊れたものとして残す（次の保存で消えないように）
      preserveBrokenSettings(path);
      cache = firstSettings();
    } else {
      const read = sanitizeSettings(mergeSettings(DEFAULT_SETTINGS, raw as Partial<Settings>));
      cache = readOldShape(read);
      // 以前の形を読み替えたら、1 度だけ書き戻す（書けなくても読み替えたものを使う）
      if (cache !== read) try { writeSettings(path, cache); } catch { /* 次の起動でまた読み替える */ }
    }
  }
  // fast がまだ保存されていない人だけ、初めの値を決める（移行専用の処理は置かない）
  if (!cache!.fast) cache!.fast = initialFastSettings();
  return cache!;
}

/** 読めない設定ファイルを退避する（元のファイルは上書きしない） */
function preserveBrokenSettings(path: string): void {
  try {
    let backup = `${path}.broken`;
    for (let i = 2; existsSync(backup); i++) backup = `${path}.broken-${i}`;
    renameSync(path, backup);
  } catch { /* 退避できなくても既定の設定で続ける */ }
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
  const next = sanitizeSettings(mergeSettings(loadSettings(path), patch));
  // 値が undefined の項目は消す（オンボーディングの途中経過など、任意の節を片付けるため）
  for (const [k, v] of Object.entries(patch ?? {})) if (v === undefined) delete (next as unknown as Record<string, unknown>)[k];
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

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? v as T : fallback;
const finite = (v: unknown, fallback: number): number => typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const bool = (v: unknown, fallback: boolean): boolean => typeof v === 'boolean' ? v : fallback;
const stringList = (v: unknown): string[] | undefined =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? v as string[] : undefined;

/** 読み込んだ値の形を確かめ、壊れた項目だけ既定に戻す（設定画面が例外で真っ白にならないように） */
export function sanitizeSettings(s: Settings): Settings {
  const d = DEFAULT_SETTINGS;
  const call: Record<string, unknown> = isRecord(s.call) ? s.call : {};
  const character: Record<string, unknown> = isRecord(s.character) ? s.character : {};
  const permissions: Record<string, unknown> = isRecord(s.permissions) ? s.permissions : {};
  const routing: Record<string, unknown> = isRecord(s.routing) ? s.routing : {};
  const agents = Array.isArray(s.agents) ? s.agents.flatMap((a): AgentProfile[] => {
    if (!isRecord(a) || typeof a.id !== 'string' || typeof a.kind !== 'string') return [];
    return [{
      id: a.id, kind: a.kind as AgentProfile['kind'],
      label: typeof a.label === 'string' ? a.label : a.kind,
      model: typeof a.model === 'string' ? a.model : '',
      ...(typeof a.baseUrl === 'string' ? { baseUrl: a.baseUrl } : {}),
      ...(typeof a.secretRef === 'string' ? { secretRef: a.secretRef } : {}),
      ...(typeof a.name === 'string' ? { name: a.name } : {}),
      level: a.level === 1 || a.level === 2 || a.level === 3 ? a.level : 1,
      enabled: bool(a.enabled, true),
    }];
  }) : null;
  const next: Settings = {
    version: 1,
    lang: oneOf(s.lang, ['ja', 'en'] as const, d.lang),
    sound: bool(s.sound, d.sound),
    onboarded: bool(s.onboarded, d.onboarded),
    ...(isRecord(s.onboarding) ? { onboarding: s.onboarding as unknown as Settings['onboarding'] } : {}),
    call: {
      micOnAtStart: bool(call.micOnAtStart, d.call.micOnAtStart),
      stt: oneOf(call.stt, ['auto', 'cohere-gpu', 'cohere-nano'] as const, d.call.stt),
      tts: 'supertonic',
      ...(typeof call.voiceId === 'string' ? { voiceId: call.voiceId } : {}),
      ...(typeof call.micId === 'string' ? { micId: call.micId } : {}),
      ...(typeof call.speakerId === 'string' ? { speakerId: call.speakerId } : {}),
      speed: oneOf(call.speed, ['slow', 'mid', 'fast'] as const, d.call.speed),
      barge: bool(call.barge, d.call.barge),
    },
    agents: agents === null ? d.agents : (agents.length || s.agents.length === 0 ? agents : d.agents),
    ...(isRecord(s.fast) && typeof s.fast.enabled === 'boolean' ? {
      fast: {
        enabled: s.fast.enabled,
        ...(s.fast.way === 'local' || s.fast.way === 'openrouter' ? { way: s.fast.way } : {}),
      },
    } : {}),
    routing: {
      skipAt: finite(routing.skipAt, d.routing.skipAt),
      ...(typeof routing.split === 'boolean' ? { split: routing.split } : {}),
      ...(stringList(routing.list) ? { list: stringList(routing.list) } : {}),
      ...(isRecord(routing.tiers) && stringList(routing.tiers.light) && stringList(routing.tiers.normal) && stringList(routing.tiers.heavy) ? {
        tiers: {
          light: stringList(routing.tiers.light)!,
          normal: stringList(routing.tiers.normal)!,
          heavy: stringList(routing.tiers.heavy)!,
        },
      } : {}),
      ...(stringList(routing.pc) ? { pc: stringList(routing.pc) } : {}),
    },
    contextSource: oneOf(s.contextSource, ['claude', 'codex'] as const, d.contextSource),
    ...(isRecord(s.workspace) && typeof s.workspace.path === 'string' ? { workspace: { path: s.workspace.path } } : {}),
    permissions: { borrowMouse: bool(permissions.borrowMouse, d.permissions.borrowMouse) },
    character: {
      name: typeof character.name === 'string' ? character.name : d.character.name,
      look: oneOf(character.look, ['gold', 'plat', 'amber'] as const, d.character.look),
      voice: oneOf(character.voice, ['soft', 'calm', 'crisp'] as const, d.character.voice),
      persona: oneOf(character.persona, ['polite', 'casual', 'short'] as const, d.character.persona),
      note: typeof character.note === 'string' ? character.note : d.character.note,
      size: oneOf(character.size, ['s', 'm', 'l'] as const, d.character.size),
      reduceMotion: bool(character.reduceMotion, d.character.reduceMotion),
    },
    ...(isRecord(s.place) && typeof s.place.display === 'number' && Number.isFinite(s.place.display)
      && (s.place.corner === 'tl' || s.place.corner === 'tr' || s.place.corner === 'bl' || s.place.corner === 'br')
      && typeof s.place.dx === 'number' && Number.isFinite(s.place.dx)
      && typeof s.place.dy === 'number' && Number.isFinite(s.place.dy) ? {
      place: { display: s.place.display, corner: s.place.corner, dx: s.place.dx, dy: s.place.dy },
    } : {}),
  };
  return next;
}

/** 試験用 */
export const resetSettingsCache = (): void => { cache = null; };
