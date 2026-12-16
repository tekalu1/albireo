// 設定の保存。置き場：<userData>/settings.json（Windows は %APPDATA%/Albireo/settings.json）。
// 秘密の値はここに入れない（store/secrets.ts）。
import { app } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DEFAULT_AGENT } from '@shared/agent';
import type { Settings } from '@shared/settings';

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  lang: 'ja',
  theme: 'dark',
  sound: true,
  onboarded: false,
  call: { micOnAtStart: true, stt: 'auto', tts: 'supertonic', speed: 'mid', barge: true },
  agents: [DEFAULT_AGENT],
  routing: { skipAt: 85 },
  permissions: { borrowMouse: true },
  character: { name: 'Albireo', look: 'gold', voice: 'soft', persona: 'polite', note: '', size: 'm' },
};

export const settingsPath = (): string => join(app.getPath('userData'), 'settings.json');

let cache: Settings | null = null;

export function loadSettings(path = settingsPath()): Settings {
  if (cache) return cache;
  try {
    cache = existsSync(path) ? mergeSettings(DEFAULT_SETTINGS, JSON.parse(readFileSync(path, 'utf8'))) : firstSettings();
  } catch {
    cache = firstSettings();
  }
  return cache!;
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
  mkdirSync(dirname(path), { recursive: true });
  // 途中で落ちても壊れないよう、別の名前に書いてから置き換える
  writeFileSync(`${path}.tmp`, JSON.stringify(next, null, 2));
  renameSync(`${path}.tmp`, path);
  cache = next;
  return next;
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
