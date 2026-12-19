// 覚えた自分の声（1 本の単位ベクトル）の保存・照合・覚え直し。
// - 音は保存しない。保存するのは 192 個の数（16 bit に丸めて約 0.4 KB）と回数・日時だけで、使い続けても増えない
// - safeStorage で暗号化して <userData>/voice-profile.bin に置く。暗号化が使えない PC では保存しない（覚えていない扱いのまま、誰の声でも聞く）
// - 特徴は議事録の話者分けと同じ部品（src/main/notes/voiceprint.ts の sharedVoiceprint）で取る
import { app, safeStorage } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { VoiceEnrollResult, VoiceProfileStatus } from '@shared/voice';
import { sharedVoiceprint, VOICE_MODEL } from '../notes/voiceprint';
import type { SpeakerGate } from './listening';
import { averageVoice, blendVoice, decodeProfile, encodeProfile, similarity, unitVector, type VoiceProfile } from './self-voice';

/** 話しているときの照合を待つ間。超えたら照合できなかった扱い（誰の声でも聞く側に倒す） */
const SCORE_WAIT_MS = 3000;
/** 手本の文の数 */
export const ENROLL_SENTENCES = 3;

const profilePath = () => join(app.getPath('userData'), 'voice-profile.bin');
let cache: VoiceProfile | null | undefined;
const listeners = new Set<(status: VoiceProfileStatus) => void>();

export function onProfileChange(fn: (status: VoiceProfileStatus) => void) { listeners.add(fn); return () => listeners.delete(fn); }
function changed() { const status = profileStatus(); for (const fn of listeners) fn(status); }

export function loadProfile(): VoiceProfile | null {
  if (cache !== undefined) return cache;
  cache = null;
  try {
    const path = profilePath();
    if (existsSync(path) && safeStorage.isEncryptionAvailable()) {
      cache = decodeProfile(safeStorage.decryptString(readFileSync(path)), VOICE_MODEL.id, VOICE_MODEL.dim);
    }
  } catch { cache = null; }
  return cache;
}

function saveProfile(profile: VoiceProfile): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false;
  const path = profilePath();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, safeStorage.encryptString(encodeProfile(profile)));
  renameSync(`${path}.tmp`, path);
  cache = profile;
  return true;
}

export function profileStatus(): VoiceProfileStatus {
  const profile = loadProfile();
  return profile ? { registered: true, at: profile.at } : { registered: false };
}

export function forgetProfile(): VoiceProfileStatus {
  rmSync(profilePath(), { force: true });
  cache = null;
  changed();
  return profileStatus();
}

/** 聞いて AI が動いた発話で、覚えた声を少しだけ合わせ直す（呼ぶ側が shouldUpdate で確かめてから） */
export function updateProfile(embedding: Float32Array): void {
  const profile = loadProfile();
  if (!profile) return;
  const now = Date.now();
  try { saveProfile({ ...profile, e: blendVoice(profile.e, embedding), n: profile.n + 1, up: now }); } catch { /* 書けなければ前の声のまま */ }
}

let used = false;
async function embed(pcm: Uint8Array): Promise<Float32Array | null> {
  used = true;
  return sharedVoiceprint().embed(pcm);
}

/** 話しているときの照合の口（listening.ts の SpeakerGate） */
export function speakerGate(): SpeakerGate {
  return {
    registered: () => !!loadProfile(),
    async score(pcm) {
      const profile = loadProfile();
      if (!profile) return null;
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), SCORE_WAIT_MS); timer.unref?.(); });
      try {
        const e = await Promise.race([embed(pcm).catch(() => null), timeout]);
        return e ? { similarity: similarity(profile.e, e), embedding: e } : null;
      } finally { clearTimeout(timer); }
    },
  };
}

/** 覚える前に、特徴の部品とモデル（初回は約 28 MB を取る）を用意する */
export async function prepareEnroll(): Promise<boolean> {
  used = true;
  return sharedVoiceprint().ready().catch(() => false);
}

/**
 * 読み上げた文ごとの音から、自分の声を覚える。全部の文の特徴が取れたときだけ、前の声と置き換える
 * （途中でやめた・取れなかったときは、前に覚えた声をそのまま残す）
 */
export async function enrollProfile(samples: Uint8Array[]): Promise<VoiceEnrollResult> {
  if (samples.length < ENROLL_SENTENCES) return { ok: false, reason: 'short' };
  if (!safeStorage.isEncryptionAvailable()) return { ok: false, reason: 'storage' };
  if (!await prepareEnroll()) return { ok: false, reason: 'model' };
  const list: Float32Array[] = [];
  for (const pcm of samples) {
    const e = await embed(pcm).catch(() => null);
    if (!e) return { ok: false, reason: 'short' };
    list.push(unitVector(e));
  }
  const average = averageVoice(list);
  if (!average) return { ok: false, reason: 'short' };
  const now = Date.now();
  try {
    if (!saveProfile({ v: 1, model: VOICE_MODEL.id, e: average, n: list.length, at: now, up: now })) return { ok: false, reason: 'storage' };
  } catch { return { ok: false, reason: 'storage' }; }
  changed();
  return { ok: true };
}

/** 終わるときに特徴の部品を止める（使ったときだけ） */
export function closeProfileParts() { if (used) sharedVoiceprint().close(); }
