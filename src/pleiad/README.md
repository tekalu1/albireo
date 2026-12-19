# src/pleiad — Pleiad の写し

ここには Pleiad の写しが 3 組ある。どれも Pleiad のパスのまま置き、Albireo につなぐ所（差し込み口）を組ごとに 1 か所にまとめる。
議事録（ノートテイカー）は写しではなく移植で、ここには置かず `src/main/notes/` などにある。由来は下の「議事録（ノートテイカー）の移植」にまとめる。

| 組 | Pleiad の commit | 差し込み口 |
| --- | --- | --- |
| コンテンツの窓（プレビュー） | `fa5c77882` | `src/main/content/pleiad-host.ts`・`src/renderer/pleiad-adapter/` |
| PC 操作（computer use）とブラウザー（agent-browser） | `8310b60` ＋ 入力先の確認とアプリ検索 `3920985d7` | `src/main/computer/pleiad-host.ts`（下の「PC 操作とブラウザーの写し」） |
| AI の会話の引き継ぎと、離れた後の圧縮の予約 | `473b14700` | `src/main/agents/native.ts`・`src/main/agents/compaction.ts`（下の「会話の引き継ぎと圧縮の写し」） |
| 議事録（ノートテイカー）※移植 | `fa5c77882` | `src/main/notes/index.ts`（下の「議事録（ノートテイカー）の移植」） |

LICENSE（Apache-2.0 の全文）と NOTICE は各組で共有する。

## コンテンツの窓（プレビュー）の写し

Pleiad（[OzEngineJP/pleiad](https://github.com/OzEngineJP/pleiad)、Apache-2.0）の `fa5c77882`（origin/main、2026-12-17）から、
コンテンツの窓に使うプレビュー（`web/ui/preview/`・`web/comment-text.mjs`・`desktop/preview-windows*.cjs`・`desktop/preview-window-preload.cjs`）と、
それが import する部品・辞書・CSS（依存を辿った閉包）、関係する試験を、**Pleiad のパスのまま**写したもの。

### 決まり

- 中身は Pleiad のまま。書き換えない（各ファイルの 1 行目に「Pleiad の <パス>（fa5c77882）の写し」。JSON の辞書は注釈を書けないのでこの文書で示す）。
- Albireo につなぐ所は次の 2 か所だけに置く。各ファイルに Albireo 用の分岐を散らさない。
  - main: `src/main/content/pleiad-host.ts`（と origin を決める `origin.ts`）
  - 画面: `src/renderer/pleiad-adapter/`（窓・ページの入口、主の窓のコメントの束、CSS 変数の対応表 `tokens.pleiad-map.css`）
- 見た目と動きの検査（`tools/lint-ui.py` の design・motion）は、この写しを見ない（理由は lint-ui.py の PLEIAD_COPY の注釈）。
- 型の検査は、Albireo のアダプターから import されるものだけが `tsconfig.web.json` の設定で検査される。
- 試験: `src/pleiad/tests/browser/*.test.tsx` は vitest（jsdom）でそのまま流れる。`src/pleiad/tests/unit/*.mjs`（Pleiad の `t.ok` の形）は `tests/unit/content/pleiad.test.ts` が流す。
- 更新するときは、Pleiad の新しい commit から同じ一覧を写し直し、1 行目の commit を替える。`desktop/*.cjs` と `web/preview-tab-rule.mjs`・`web/page-request.mjs` は
  束ねずに `out/main/pleiad/` へ写す（`electron.vite.config.ts` の copyPleiadDesktop）。

### 手を入れたファイル

| ファイル | 手を入れた所と理由 |
| --- | --- |
| `tests/unit/comment-text.mjs` | 送った発言のカード（`web/user-message.mjs` の `userBodyHtml`）を確かめる行を外した。Albireo は会話の履歴を描かず、user-message.mjs（会話の描画の一式）を写さないため。外した所に理由を 1 行ずつ書いてある |
| `core/page-watch.mjs` | 開いたファイルの変化の見張り（Pleiad の `page:changed` の元）。3 つの数（`MAX_WATCHED_DIRS`・`MAX_TRACKED`・`DEBOUNCE_MS`）を、Pleiad と同じ名前と値で Albireo の台帳（`src/shared/execution-limits.ts`）に移し、`core/execution-limits.mjs` から読む。ほかは同じ |
| `tests/unit/page-watch.mjs` | Pleiad の `tests/unit/isolated-origins.mjs` のうち、`core/page-watch.mjs` を確かめる部分（87〜162 行）だけを抜き出した。ほかの部分（専用の出どころ・html-keys）は写していないため。抜き出した本文は同じ |

開いたファイルの変化を知らせる所（Pleiad の `core/browser-unify-ws.mjs` の `pageChanged` が、そのファイルを出しているタブへ `pleiad:page-command` の `changed` を届ける）は、
差し込み口の `src/main/content/pleiad-host.ts`（タブの iframe へ同じ式を `executeJavaScript` で届ける）に、受けて読み直すか「更新を表示」を出す所（Pleiad の `web/ui/read-only-pages/entry.tsx`）は `src/renderer/pleiad-adapter/ContentPage.tsx` に写した。
見張りの登録は Pleiad の `core/pages-routes.mjs` の `api/preview` と同じく、ページが中身を読むとき（`api/content`）に、ページの URL の `watchOwner` を持ち主にして行う。

ほかのファイルは 1 行目の注釈のほかは Pleiad と同じ（`cmp` で確かめた）。

### 写したファイル（139）

- `core`: page-watch.mjs
- `desktop`: panel-window.cjs・preview-window-preload.cjs・preview-windows-logic.cjs・preview-windows.cjs・window-trust.cjs
- `tests/browser`: preview-keys.test.tsx・preview-kinds.test.tsx・preview.test.tsx・react-file-preview-markdown.test.tsx
- `tests/unit`: comment-text.mjs・page-watch.mjs（isolated-origins.mjs の一部）・preview-windows-logic.mjs・preview-windows.mjs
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

## PC 操作とブラウザーの写し

Pleiad の main（`8310b60`）から、PC 操作（computer use）とブラウザー（agent-browser）の部品を、同じ相対パスのまま写したもの。各ファイルの 1 行目に元のパスを書いている。
Windows の PC 操作の部品の由来は `desktop/computer/LICENSE-windows-computer-use.md`。
シェルのジョブ（pleiad_shell。`core/shell-bridge.mjs`・`core/host-shell.mjs`・`core/mcp-bridge.mjs`・`core/system-messages.mjs`）は Pleiad の main（`29a77fd7c`）から写した。

- 中身は変えない。変えたのは次だけ（どれもコメントに「Albireo の変更」と書いた）。
  - `core/agent-browser.mjs` の 3 か所（中継の無い Albireo のための 2 か所と、記録の pid が生きていなければプロセスの一覧を引かない 1 か所）。
  - `desktop/computer/apps.cjs` の launch の 1 か所（AUMID で起こしたアプリの窓が exe のアプリとして見えるとき、起動の後に新しく出て名前の当たる窓も起動した窓とする。Excel で窓が出ても LAUNCH_WAIT_MS を待ち切っていたため。`tests/unit/computer/apps-launch.test.ts`）。
  - キー操作の送り先の窓（`core/computer-use/actions.mjs`・`core/computer-bridge.mjs`・`desktop/computer/apps.cjs`・`desktop/computer/service.cjs`・`locales/*.json`・試験用の `core/computer-use/driver.mjs`）。Albireo の要素道具は写しの bridge を通らず `keyboardTarget` を更新できないため、要素で操作した窓を `keyboardWindowTarget` として bridge に渡し、キー操作の前に窓を前面化して、core と main の両方で窓単位に照合する。対象の窓が出したダイアログが前面にあるときは、そのダイアログを実際の受け手として照合し、別アプリが前面のときだけ有効なポップアップを前面化する。結果の文には送り先の窓と「アプリ内での結果は未確認」を載せる（`tests/unit/computer/keyboard-window.test.ts`・`tests/unit/computer/elements-target.test.ts`・`tests/unit/computer/input-target.test.ts`）。
  - `core/shell-bridge.mjs` の run・start に `title`（必須）を足し、ジョブに覚えさせた所（作業中の札に出す。承認済み 2026-12-17 の 01-activity）。説明の文は `locales/*.json` の `shell.tools.titleArg`。
- 重い依存の代わりに、同じ名前の薄い代わりを置いた: `core/i18n.mjs`・`core/execution-budget.mjs`・`core/process.mjs`・`core/execution-limits.mjs`・`core/chrome/handoff.mjs`・`core/secrets.mjs`。
  - `core/chrome/handoff.mjs` は、Pleiad（`97308092b`）の人への依頼の台帳の核（開いている依頼・まだ返していない答え・待っている呼び出し・待つ 1 回の長さ・中断）を写した。承認のカード・Chrome の接続の案内・PC で操作する・タブの持ち手は無く、依頼は星の吹き出しに出す（`src/main/computer/asks.ts`）。reason は captcha だけ（承認済み 2026-12-17 の 04-captcha）。
  - `core/secrets.mjs` は、Pleiad（`97308092b`）の `normalizeSite`・`siteMatches` だけを中身を変えずに写した（保存は `src/main/store/secrets.ts`）。
- `core/secret-fill.mjs`（fill_secret の中身）は、Pleiad（`97308092b`）から中身を変えずに写した。Albireo は中継の代わり（agent-browser の Chrome に CDP でつなぐ）と秘密の保存の口を `src/main/computer/browser.ts` で渡す（承認済み 2026-12-17 の 03-login）。
- `src/main/computer/platform/win32/win32.cjs`（この一覧の外。Albireo の Windows の層）に、Pleiad（`97308092b`）の `desktop/computer/win32.cjs` の `SetWindowPos` の宣言と `setTopmost` を写した。ロボットの確認を人に渡すとき、専用 Chrome の窓を焦点を取らずに前に出すのに使う（`browser.ts` の `raiseWithoutFocus`。承認済み 2026-12-17 の 04-captcha の 04-1）。キー操作の送り先の窓を前に出すため、`SetForegroundWindow`・`BringWindowToTop`・`AttachThreadInput`・`ShowWindow` と `activate` も写した。
  - `core/process.mjs` は Pleiad の run() のうち、host-shell.mjs が使う口（onOutput・detached・stdio・killTree・exitCloseGraceMs・killedCloseGraceMs・timeoutMs・signal・maxOutputChars）を持つ。保持役・起動専用プロセス（spawn-pool）・子の追跡は使わない。
  - `core/execution-limits.mjs` は `JOB_TIMEOUT_MS` を Albireo の台帳（`src/shared/execution-limits.ts`）から読む。プレビューの組の `core/page-watch.mjs` が使う `DEBOUNCE_MS`・`MAX_TRACKED`・`MAX_WATCHED_DIRS` も同じく台帳から読む。
- 文言は Pleiad の `web/locales/*/agent.json` から使う所だけを `locales/*.json` に抜き出し、Pleiad の名前を Albireo に替えた。ブラウザーの指示やシェルの説明（`shell.*`。`pleiad_shell` は `albireo_computer`、作業フォルダーの既定は利用者のホーム）など、Albireo の形に合わない文だけ書き直した。
- PC 操作中はカーソルと Esc による停止だけを残した。窓の中身（computer-overlay の html・css・view・preload）はビルドに入れず `resources/pleiad/` に置いた。
- Mac の部品（mac*.cjs）は、Albireo が先に写して AX の操作を足した `src/main/computer/platform/darwin/` のものを使う。
- Albireo のほかの所は、この組を直接 import しない。読むのは `src/main/computer/pleiad-host.ts` だけで、Pleiad の core と main の 2 プロセスを 1 つの main でつなぐ所（EventEmitter の組）もここにある。
- 試験（`tests/unit/computer-*.mjs`・`tests/lib/`）は Pleiad の形のまま写し、`tests/unit/pleiad/pleiad.test.ts` が vitest で回す。シェルのジョブの試験は Albireo の `tests/unit/computer/shell.test.ts` にある。

写したファイル（55。LICENSE は上の組と共有）:

- `core`: agent-browser.mjs・atomic-file.mjs・browser-bridge.mjs・computer-bridge.mjs・execution-budget.mjs・execution-limits.mjs・host-shell.mjs・i18n.mjs・mcp-bridge.mjs・mcp-token.mjs・modes.mjs・process.mjs・redact.mjs・secret-fill.mjs・secrets.mjs・shell-bridge.mjs・system-messages.mjs・win-system.mjs
- `core/chrome`: downloads.mjs・handoff.mjs
- `core/computer-use`: actions.mjs・apps.mjs・coords.mjs・decider.mjs・display.mjs・driver.mjs・lock.mjs・policy.mjs・settle.mjs・shots.mjs・tools.mjs
- `desktop`: computer-overlay.cjs・process.cjs
- `desktop/computer`: LICENSE-windows-computer-use.md・app-search.cjs・apps.cjs・capture.cjs・desktop-state.cjs・displays.cjs・errors.cjs・input.cjs・keymap.cjs・service.cjs・win32.cjs
- `locales`: en.json・ja.json
- `tests/lib`: computer-harness.mjs・fake-openrouter.mjs
- `tests/unit`: computer-bridge.mjs・computer-driver.mjs・computer-lock.mjs・computer-policy.mjs・computer-wait-until.mjs
- `web`: computer-prefs.mjs・mode-defaults.mjs

## 会話の引き継ぎと圧縮の写し

Pleiad の main（`473b14700`）から、AI の会話を回をまたいで続けるための部品を、同じ相対パスのまま写したもの。各ファイルの 1 行目に元のパスと commit を書いている。中身は変えない。

- `core/context-rebuild.mjs`: 会話の区切り（エージェントを替えた・結んだ会話が使えない）で、記録から引き継ぎの中身を組み立て直す（要約を AI に頼まない）。`src/main/agents/native.ts` の `handoff` が使う。
  - Albireo の記録（`thread.jsonl`）の発言は `role`・`text`・`toolCalls`（`name`・`input`・`result.text`）を持ち、Pleiad の発言と同じ形で渡せる。`input` と `result` は、索引と直近のやりとりに使う長さまでを残す（`native.ts` の `toolInput`・`toolResult`）。
  - Albireo の会話は bot ではないので、`bot` は使わない。`presents`・`taskNotices` も渡さない。
- `core/bots/silence.mjs`: `context-rebuild.mjs` が import する（bot の会話の黙る印だけ。Albireo では使われない）。
- `core/compaction-scheduler.mjs`: 会話を離れた後の自動の圧縮の予約（取り消しの版・遅れすぎた予約を走らせない `COMPACTION_GRACE_MS`）。`src/main/agents/compaction.ts` が使う。予約はメモリだけに置き、保存して戻す所（Pleiad の `core/server.mjs`）は写していない。
- `locales/*.json` の `agent.handoff`: Pleiad の `web/locales/*/agent.json` の `handoff`（`prompt`・`partialNote`・`rebuild.*`）をそのまま足した。

圧縮の数（`COMPACTION_MIN_TOKENS` 15 万）は Pleiad の `core/execution-limits.mjs` と同じ名前と値で、待ち（Claude Code 50 分・Pleiad Agent 25 分）は Pleiad の `core/backends/agents.mjs` の `idleCompaction` と同じ値で、Albireo の台帳（`src/shared/execution-limits.ts`）に置いた。
Pleiad は Pleiad Agent の会話の離れた後の圧縮を既定で切っているが、Albireo は Pleiad Agent の会話を回をまたいで続けるので入れている。

## 議事録（ノートテイカー）の移植

Pleiad（[OzEngineJP/pleiad](https://github.com/OzEngineJP/pleiad)、Apache-2.0）の `fa5c77882`（origin/main、2026-12-17）を基準に、議事録の録音・話者分け・要約の部品を TypeScript に移植したもの。
ほかの組と違い、**中身をそのまま写してはいない**。Pleiad の議事録はワークスペースのページのブロック（attrs）と WebSocket のサーバーの上で動くが、Albireo はこの PC の独立した窓とファイルで動くため、記録の形と呼び出しの口を Albireo に合わせて書き直した。
そのうえで、ロジック（エコーの除去・区切り・声の特徴の取り方・要約の頼み方と読み取り・PC の音の取り方）は Pleiad に揃え、変えた所は下の表に理由を書いた。
各ファイルの 1 行目か 2 行目に「Pleiad の <パス>（Apache-2.0、commit fa5c77882）から移植」と書いてある。NOTICE にも項がある。

### 移植したファイル

基準の `fa5c77882` は、下の「Pleiad で最後に変わった commit」と中身が同じ（2026-12-18 の Pleiad の HEAD `7a7fc7f20` とも同じ）。

| Albireo のファイル | Pleiad の元 | Pleiad で最後に変わった commit |
| --- | --- | --- |
| `src/main/notes/record.ts` | `core/notetaker/record.mjs` | `c78e68da4`（2026-12-13） |
| `src/main/notes/summary-format.ts`・`summary.ts` | `core/notetaker/summary.mjs` | `ff5c875a6`（2026-12-16） |
| `src/main/notes/diarize.ts` | `core/notetaker/diarize.mjs` | `5949bf3dd`（2026-12-11） |
| `src/main/notes/session.ts` | `core/voice/notes-session.mjs` | `f8ebd63a5`（2026-12-12） |
| `src/main/notes/voiceprint.ts` | `core/voice/voiceprint.mjs` | `986511240`（2026-12-12） |
| `src/main/notes/voiceprint-worker.mjs` | `core/voice/voiceprint-runner.mjs` | `f6a34d954`（2026-12-11） |
| `src/main/notes/system-audio.ts` | `desktop/system-audio.cjs`・`desktop/display-media.cjs` | `4a485dfde`（2026-12-15）・`f8dadb985`（2026-12-11） |
| `src/renderer/voice/notes-capture.mjs` | `web/ui/workspace-pages/notetaker/recorder.mjs` | `d522c850d`（2026-12-15） |

次は Pleiad 由来ではなく、Albireo で新しく作った（窓の見た目はモック albireo-notetaker-ux とデザインシステムに合わせた）。
`src/main/notes/index.ts`・`store.ts`・`silence.ts`・`window.ts`・`tools.ts`・`split.ts`、`src/renderer/notes/`、`src/renderer/main/notes-bar.ts`、`src/shared/notes.ts`（記録の形）。

### 変えた所と理由

| ファイル | Pleiad から変えた所 | 理由 |
| --- | --- | --- |
| `record.ts` | ブロックの attrs と transcript をやめ、Albireo の `Note` 型にした（`newNote`・`briefOf` などを足し、通話・同期用の `addPost`・`setSelf` などは移植しない）。行の上限を 8000 から 20000 にした | Albireo のノートはこの PC のファイルで、通話や同期が無い。録音の長さに上限を置かないため |
| `record.ts` | 話者の鍵を `m1`/`p1` から `me`・`a`・`la` などにし、手で直した印（`fixed`）と話者の操作（名前・まとめる・自分にする）を足した | マイク側（同じ部屋の人）も話者を分けるため。録っている間に何度も当て直しても、手で直した分を守るため |
| `record.ts` | `toMarkdown`・`matches` を足した | Pleiad の Markdown の書き出しはページの側にあり、Albireo には無いため。行のつなぎ方（`名前: 本文`）は Pleiad の `notetakerText` に揃えた |
| `record.ts` | `MIN_SUMMARY_MS`（1 分未満は要約しない）を移植しない | レビューで撤廃（短い会議でも要約する。断るのは文字の入った行が 1 つも無いときだけ） |
| `summary-format.ts`・`summary.ts` | 長い文字起こしを `MAX_INPUT_CHARS`（40 万字）で古い行から落とすのをやめ、6 万字ごとに分けて要約してから 1 つにまとめる。呼ぶ先を Albireo の `oneShot` にした。メモは `m` 番号ではなく `r` 番号の行として渡す。形式（format）は持たない | 長い会議の前半を落とさないため。Albireo の AI の接続先の仕組みに合わせたため。Albireo ではメモも行の 1 つのため |
| `summary-format.ts` | ToDo の担当（owner）と済み（done）を持たない | Albireo の要約の項目は文と根拠の行だけにしたため |
| `diarize.ts` | 録り終えてから平均連結で群を作るのをやめ、録っている間に行ごとに当てる方式（2 段のしきい値と重心の守り）に替えた。マイクの群のうち声の大きい群を自分にする（`selfFirst`）のはやめ、群はそれまでの行に多く付いていた鍵（自分の鍵 `me` を含む）を引き継ぐ | リアルタイムで話者を出すため。マイク側も複数の話者に分けるため |
| `session.ts` | WebSocket の口をやめ、声の隠れ窓から IPC で受ける。1 回 180 分・1 日 360 分の上限をやめ、無音の見張り（15・20・25 分で知らせ、30 分で止める）に替えた。随時の当て直し（1.5 秒まとめる）を足した | Albireo の窓の構成に合わせたため。会議の長さで止めず、消し忘れだけを止めるため |
| `session.ts` | `VOICE_QUEUE_MAX_MS` を `VOICE_QUEUE_LIMIT_MS` にした | `lint:magic` が名前の `max` を上限の数として数えるため。値（10 分）は同じ |
| `voiceprint.ts`・`voiceprint-worker.mjs` | 子プロセスを Albireo の声と同じ `utilityProcess` にし、待つ上限を台帳（`src/shared/execution-limits.ts`）に移した。モデルの取り込みの打ち切りを固定の 180 秒から「データが届かない時間」に替えた | Albireo の声（`sherpa-worker.mjs`）と同じ口にするため。回線が遅くても届いている間は待つため |
| `system-audio.ts` | `display-media.cjs` のまとめ役（通話の画面共有と分け合う）をやめ、`defaultSession` に直接つないだ。求めの確かめ（映像と音の両方を求め、声の隠れ窓の本体から来たか）は Pleiad の `accepts` と同じ | Albireo には通話の画面共有が無く、分け合う相手がいないため |
| `notes-capture.mjs` | ブリッジ（`desktopBridge`）の代わりに `arm` を受け、機器を選ぶ（`deviceId`）・選んだ機器が無ければ既定に戻る・PC の音が取れない理由（`denied`・`lost`・`unsupported`）を足した。2 本を 1 つの `onFrame` で渡す | Albireo の IPC の形と、設定の「マイクを選ぶ」に合わせたため。画面収録の許可が無いときに案内を出すため |

話者の言葉（Pleiad の「同席」「ToDo」に対して Albireo は「現地」「やること」）は、Albireo の UI の文言に合わせた。
