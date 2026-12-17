// Albireo: Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0）の core/chrome/handoff.mjs の代わり。
// browser-bridge.mjs が使う HANDOFF_REASONS だけ（Albireo は hand_to_user を載せない）。
export const HANDOFF_REASONS = ['login', 'captcha', 'two_factor', 'payment', 'other'];
