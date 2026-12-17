# Pleiad から写した部品

このフォルダーは [Pleiad](https://github.com/OzEngineJP/pleiad)（Apache License 2.0。全文は [LICENSE](LICENSE)）の main（commit 8310b60）から、
PC 操作（computer use）とブラウザー（agent-browser）の部品を、同じ相対パスのまま写したものです。各ファイルの 1 行目に元のパスを書いています。
Windows の PC 操作の部品の由来は [desktop/computer/LICENSE-windows-computer-use.md](desktop/computer/LICENSE-windows-computer-use.md)。

- 中身は変えない。変えたのは `core/agent-browser.mjs` の 2 か所だけ（中継の無い Albireo のため。コメントに「Albireo の変更」と書いた）。
- 重い依存の代わりに、同じ名前の薄い代わりを置いた: `core/i18n.mjs`・`core/execution-budget.mjs`・`core/process.mjs`・`core/chrome/handoff.mjs`・`desktop/i18n.cjs`。
- 文言は Pleiad の `web/locales/*/agent.json`・`desktop.json` から使う所だけを `locales/*.json` に抜き出し、Pleiad の名前を Albireo に替えた。ブラウザーの指示など、Albireo の形に合わない文だけ書き直した。
- 窓の中身（computer-overlay の html・css・view・preload）はビルドに入れず `resources/pleiad/` に置いた。
- Mac の部品（mac*.cjs）は、Albireo が先に写して AX の操作を足した `src/main/computer/platform/darwin/` のものを使う。
- 試験（`tests/unit/*.mjs`・`tests/lib/`）は Pleiad の形のまま写し、`tests/unit/pleiad/pleiad.test.ts` が vitest で回す。
- 組み立て（Pleiad の core と main の 2 プロセスを 1 つの main でつなぐ所）は `src/main/computer/host.ts`。
