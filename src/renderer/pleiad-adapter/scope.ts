// Albireo の画面の側のアダプターが共有する決まり（main の側は src/main/content/pleiad-host.ts と同じ値）。
/** 会話の鍵（Pleiad のコメント・書き込みは会話ごと。Albireo の会話は 1 つ） */
export const SCOPE = 'albireo';
/** Pleiad の読み取り専用ページの場所（web/pages/bridge.mjs が会話の鍵とページを読む形） */
export const PAGE_PREFIX = `/_pleiad/s/${SCOPE}/`;
/** AI が印を足した・中身が変わったことを、主の窓からページへ伝える */
export const CONTENT_CHANNEL = 'albireo-content';
