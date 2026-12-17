# src/pleiad — Pleiad のプレビューの写し

Pleiad（[OzEngineJP/pleiad](https://github.com/OzEngineJP/pleiad)、Apache-2.0）の `fa5c77882`（origin/main、2026-12-17）から、
コンテンツの窓に使うプレビュー（`web/ui/preview/`・`web/comment-text.mjs`・`desktop/preview-windows*.cjs`・`desktop/preview-window-preload.cjs`）と、
それが import する部品・辞書・CSS（依存を辿った閉包）、関係する試験を、**Pleiad のパスのまま**写したもの。

## 決まり

- 中身は Pleiad のまま。書き換えない（各ファイルの 1 行目に「Pleiad の <パス>（fa5c77882）の写し」。JSON の辞書は注釈を書けないのでこの文書で示す）。
- Albireo につなぐ所は次の 2 か所だけに置く。各ファイルに Albireo 用の分岐を散らさない。
  - main: `src/main/content/pleiad-host.ts`（と origin を決める `origin.ts`）
  - 画面: `src/renderer/pleiad-adapter/`（窓・ページの入口、主の窓のコメントの束、CSS 変数の対応表 `tokens.pleiad-map.css`）
- 見た目と動きの検査（`tools/lint-ui.py` の design・motion）は、この写しを見ない（理由は lint-ui.py の PLEIAD_COPY の注釈）。
- 型の検査は、Albireo のアダプターから import されるものだけが `tsconfig.web.json` の設定で検査される。
- 試験: `src/pleiad/tests/browser/*.test.tsx` は vitest（jsdom）でそのまま流れる。`src/pleiad/tests/unit/*.mjs`（Pleiad の `t.ok` の形）は `tests/unit/content/pleiad.test.ts` が流す。
- 更新するときは、Pleiad の新しい commit から同じ一覧を写し直し、1 行目の commit を替える。`desktop/*.cjs` と `web/preview-tab-rule.mjs`・`web/page-request.mjs` は
  束ねずに `out/main/pleiad/` へ写す（`electron.vite.config.ts` の copyPleiadDesktop）。

## 手を入れたファイル

| ファイル | 手を入れた所と理由 |
| --- | --- |
| `tests/unit/comment-text.mjs` | 送った発言のカード（`web/user-message.mjs` の `userBodyHtml`）を確かめる行を外した。Albireo は会話の履歴を描かず、user-message.mjs（会話の描画の一式）を写さないため。外した所に理由を 1 行ずつ書いてある |

ほかのファイルは 1 行目の注釈のほかは Pleiad と同じ（`cmp` で確かめた）。

## 写したファイル（137）

- `desktop`: panel-window.cjs・preview-window-preload.cjs・preview-windows-logic.cjs・preview-windows.cjs・window-trust.cjs
- `tests/browser`: preview-keys.test.tsx・preview-kinds.test.tsx・preview.test.tsx・react-file-preview-markdown.test.tsx
- `tests/unit`: comment-text.mjs・preview-windows-logic.mjs・preview-windows.mjs
- `web/channels`: bot-icon.mjs
- `web/controls`: base.css
- `web/locales/en`: channels.json・control.json・pages.json・tabs.json・ui.json
- `web/locales/ja`: channels.json・control.json・pages.json・tabs.json・ui.json
- `web/pages`: bridge.mjs・content.css・media.mjs・pages.css
- `web/remote`: browser-view.mjs・browser-wire.mjs
- `web/ui/components`: Button.tsx・DelayedWait.tsx・Dialog.tsx・Glyph.tsx・Input.tsx・Menu.tsx・PlainMenu.tsx・Popover.tsx・RunningMark.tsx・Shown.tsx・Tabs.tsx・overlays.css・useOverlay.ts・useShownMotion.ts
- `web/ui/data`: preview-window-mount.mjs
- `web/ui/preview-window`: ChromeTab.tsx・PreviewWindow.tsx・index.tsx
- `web/ui/preview`: CommentLayer.tsx・CommentTray.tsx・Head.tsx・Preview.tsx・bodies.tsx・comments.ts・icons.tsx・ink.ts・kind-bodies.tsx・kinds.ts・preview.css・snapshot.ts・stage.ts
- `web/ui/read-only-pages`: Media.tsx・model.ts・page.css
- `web/ui/side-tools`: BrowserControlBadge.tsx・FilePreviewContent.tsx・ImageLightbox.tsx・PhoneInputSheet.tsx・ToolIcon.tsx・VisualizationFrame.tsx・translations.ts
- `web/ui`: shown-state.mjs
- `web`: attach-upload.mjs・attachment-operations.mjs・browser-confirm-policy.mjs・browser-icon-paths.mjs・chat-annotations.mjs・chat-ref.mjs・chrome-control.mjs・chrome-profile-model.mjs・client-format.mjs・combo.mjs・comment-text.mjs・computer-use.mjs・delegate-result.mjs・delegation-routing-view.mjs・dismiss-popup.mjs・dom.mjs・file-actions.mjs・file-keys.mjs・file-preview-content.mjs・file-reference.mjs・folder-upload.mjs・frame-routes.mjs・git.css・host-media.mjs・host-ref.mjs・i18n-namespaces.mjs・i18n.mjs・icons.mjs・keyboard.mjs・link-menu.mjs・link-open.mjs・md-decorations.mjs・md-mermaid-browser.mjs・md-mermaid-sandbox.mjs・md-mermaid.mjs・md-render.mjs・md-structure.mjs・message-link.mjs・motion.mjs・operation-access.mjs・page-coords.mjs・page-request.mjs・phone-input.mjs・plus-key-row.mjs・preview-confirm.mjs・preview-tab-rule.mjs・preview-tab-state.mjs・preview-window.css・react-entry.mjs・render.mjs・run-arc-path.mjs・screencast-frame.mjs・search-terms.mjs・server-clock.mjs・shell-bridge.mjs・tab-drag.mjs・terminal.mjs・tokens.css・tool-bundle.mjs・tool-change.mjs・tool-input-lazy.mjs・url-detect.mjs・visualize-document.mjs・visualize-frame.mjs・visualize-reference.mjs
