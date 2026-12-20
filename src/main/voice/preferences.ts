import type { Lang, Settings, VoiceKind } from '@shared/settings';

// Supertonic-3 の voice.bin は F1〜F5、M1〜M5 の順。通話と声の見本で同じ設定を使う。
const speakers = { soft: 0 /* F1 */, calm: 6 /* M2 */, crisp: 2 /* F3 */ } satisfies Record<VoiceKind, number>;
const speeds = { slow: 0.85, mid: 1, fast: 1.2 };

export function speechOptions(voice: VoiceKind, speed: Settings['call']['speed']) {
  return { sid: speakers[voice] ?? speakers.soft, speed: speeds[speed] ?? speeds.mid };
}

/**
 * 読み上げる文の言語を選ぶ。日本語の字が入っていれば ja、英字だけなら en（UI が日本語でも英語の返事を
 * 日本語として読まない）。どちらの字も無い文（数字だけなど）は設定の言語に従う。
 */
export function speechLanguage(text: string, fallback: Lang): Lang {
  if (/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(text)) return 'ja';
  if (/[A-Za-z]/.test(text)) return 'en';
  return fallback;
}
