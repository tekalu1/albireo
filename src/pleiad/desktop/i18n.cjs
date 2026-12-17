// Albireo: Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0）の desktop/i18n.cjs の代わり。
// computer-overlay.cjs は options.t が無いときだけこれを読む。Albireo は src/main/computer/pleiad-host.ts から t を渡すので、ここは鍵をそのまま返すだけ。
module.exports = { t: key => key };
