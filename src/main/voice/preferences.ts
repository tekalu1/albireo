import type { Settings, VoiceKind } from '@shared/settings';

// Supertonic-3 の voice.bin は F1〜F5、M1〜M5 の順。通話と声の見本で同じ設定を使う。
const speakers = { soft: 0 /* F1 */, calm: 6 /* M2 */, crisp: 2 /* F3 */ } satisfies Record<VoiceKind, number>;
const speeds = { slow: 0.85, mid: 1, fast: 1.2 };

export function speechOptions(voice: VoiceKind, speed: Settings['call']['speed']) {
  return { sid: speakers[voice] ?? speakers.soft, speed: speeds[speed] ?? speeds.mid };
}
