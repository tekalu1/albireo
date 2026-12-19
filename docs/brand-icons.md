# エージェント・接続先のアイコン（出典）

エージェントの選択肢・接続先の行に出す各社のロゴ。インライン SVG として
`src/renderer/foundation/setup/brand.js` に置き、色は `foundation/tokens.parts.css` の `--brand-*` と
`foundation/setup/parts.css` で付ける（ライト・ダークの両方の地で見えるように）。

| 使う場所 | brand.js の id | 出典 | 備考 |
| --- | --- | --- | --- |
| Claude Code / Claude のログイン / Anthropic | `claude` | `Pleiad の web/brand/claude.svg`（Pleiad の `web/brand/README.md` より: https://claude.ai/favicon.svg をそのまま） | 公式の色 `#D97757`（`--brand-claude`） |
| Codex / OpenAI | `openai` | `Pleiad の web/brand/openai.svg`（LobeHub icons, MIT: https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/openai.svg） | `currentColor` |
| OpenCode | `opencode` | `Pleiad の web/brand/opencode.svg`（LobeHub icons, MIT） | `currentColor` |
| Antigravity | `antigravity` | `Pleiad の web/brand/antigravity.svg`（LobeHub icons, MIT） | `currentColor` |
| Devin | `devin` | `Pleiad の web/brand/devin.svg`（LobeHub icons, MIT） | `currentColor` |
| Grok | `grok` | `Pleiad の web/brand/grok.svg`（LobeHub icons, MIT） | `currentColor` |
| Copilot CLI | `copilot` | `Pleiad の web/brand/copilot.svg`（LobeHub icons, MIT: https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/copilot.svg） | `currentColor` |
| Fireworks | `fireworks` | 公式サイトのアイコン: https://fireworks.ai/icon.svg（https://fireworks.ai/ の `<link rel="icon" type="image/svg+xml">` が指すもの。2026-12-17 取得） | 地 `#f9f7f5`・印 `#280016`（`--brand-fw-bg` / `--brand-fw-fg`）。どちらの地でも見える |
| OpenRouter | `openrouter` | 公式のブランドアセット: https://openrouter.ai/brand/v2/openrouter-glyph-light.svg と https://openrouter.ai/brand/v2/openrouter-glyph-dark.svg（https://openrouter.ai/ のロゴと同じ glyph。2026-12-17 取得） | ライトの地は `#7624F4`、ダークの地は `#C8FF00`（`--brand-or-light` / `--brand-or-dark`）を地の明暗で切り替える |
| カスタムの API | `custom` | Albireo の既存の `plug` アイコン（`foundation/parts.js` の ICONS） | 汎用。`currentColor` |

各ロゴは各社の商標。ここでは接続先・エージェントを見分けるためだけに使う。
