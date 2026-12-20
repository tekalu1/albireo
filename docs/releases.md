# リリース

Windows と Mac の版は、GitHub のタグを push すると GitHub Actions（`.github/workflows/release.yml`）が組み立てて GitHub Release に載せる。
Windows は x64 の NSIS インストーラー（`.exe`）だけ。
Mac は Intel（x64）と Apple Silicon（arm64）の `.dmg` と `.zip`（`.zip` は自動更新に使う）。

## 版を上げる

既定ではパッチを 1 つ上げる（`0.1.0` → `0.1.1`）。
版を出す道具は `scripts/release.mjs` の 1 本だけ。

先行版を作るときは `node scripts/release.mjs prepare --beta` を使う。`--dry-run` や題の指定も併用できる。
`0.1.27` からは `0.1.28-beta.1`、続けて `--beta` を付けると `0.1.28-beta.2` になる。
先行版から `--beta` を外して `prepare` すると、同じ番号の正式版 `0.1.28` になる。
公開の手順は共通で、`publish` には枝から取る版か、先行版の末尾まで含む版を使う。

main はリポジトリの ruleset で、CI（`.github/workflows/ci.yml`）の `check` が通らないと入らない。
GitHub の画面で入れる（Merge・Squash・Rebase）とコミッターに GitHub のプロフィール名が入るので、画面では入れない。
CI が通った `release/<版>` の head を、そのまま main へ fast-forward で送る。
コミットの作者・コミッター・タグを打つ人は git の設定（`user.name`・`user.email`）になる。公開のリポジトリなので GitHub の noreply のメールにしておく。

流れは 2 段に分かれる。CI を待つのは人（か依頼元）で、スクリプトは待ち続けない。

1. 版のコミットと PR（`prepare`）
   1. 版に入れる変更を origin/main の上に載せた枝（main そのものでもよい）で `node scripts/release.mjs prepare --dry-run` を流し、上がる版と作る枝（`release/0.1.1`）と、リリースノートに集まる項目を確かめる。
   2. 集まった項目から、版の題を日英で 1 行ずつ決める（下の「リリースノート」）。見える項目が無ければ題は要らない。
   3. `node scripts/release.mjs prepare --title-ja "<題>" --title-en "<題>"` で `release/<版>` の枝を作り、`package.json` と `package-lock.json` の版を上げ、
      断片（`releases/unreleased/*.json`）を `releases/<版>.json` に集めて断片を消し、コミット（`R: 版を 0.1.1 にする`）し、枝を origin へ送って main への PR を作る（`gh pr create`）。
2. CI の `check` が PR で通るのを待つ（人か依頼元）。
3. main へ入れてタグを打つ（`publish`）
   1. `node scripts/release.mjs publish 0.1.1 --dry-run` で、送る head と CI の結果を確かめる（今の枝が `release/0.1.1` なら版は省ける）。
   2. `node scripts/release.mjs publish 0.1.1` で、`origin/release/0.1.1` の head の CI の `check` が通ったことを 1 回だけ確かめ、
      その head を main へ fast-forward で送り、注釈付きタグ（`v0.1.1`）を一緒に送る（`git push --atomic origin <head>:refs/heads/main refs/tags/v0.1.1`）。
      PR は main がその head を含むので、GitHub が「マージ済み」にする。

`prepare` は、作業ツリーに未コミットの変更があるとき・今の HEAD が origin/main を含まないとき・版がもう上がっているとき・同じ枝かタグがあるとき・
断片の形が崩れているとき・見える項目があるのに題が無いときは止まる。
`publish` は、CI の `check` がまだ終わっていないか通っていないとき・main が `release/<版>` の外へ進んでいるとき（載せ直して送り、CI をやり直す）・同じタグがあるときは止まり、何も送らない。
載せ直したら新しい断片が入っていることがある。CI が止めるので、`releases/<版>.json` に手で移して断片を消す。

## リリースノート

使う人が読む「その版で変わること」の原稿。アプリの設定の「アップデート」の画面と、GitHub の Release の本文が同じ原稿を読む。
手本は Pleiad の `releases/`。Albireo は節の題を自由に書かず種類を 4 つに決め、日本語と英語の両方を書く。

1. 変更ごと：PR が `releases/unreleased/<名前>.json` を 1 つ足す（名前は英小文字・数字・ハイフン。PR ごとに別の名前にする）。

   ```json
   { "kind": "better", "items": [
     { "ja": "会話と画面の反応が速くなりました。", "en": "Conversations and the screen respond faster." }
   ] }
   ```

   - `kind` は `notice`（更新の前に）・`new`（新しくできること）・`better`（よくなったこと）・`fix`（直したこと）。1 つの断片は 1 つの種類。
   - `items` は 1〜3 項目。`ja` と `en` の両方。1 行・ja は 90 字まで・en は 160 字まで・ja は「。」で終える。
   - 読む人は Albireo を使う人。何ができるようになったか・何が変わるかを、使う場面の言葉で書く（「〜できるようになりました」「〜を直しました」）。
     コミットの頭（`feat:`）・バッククォート・パス・拡張子・`#123`・IPC・renderer・lint・CI・e2e・リファクタなどの開発の言葉は書かない。
   - 使う人に見えない変更（試験・内部の作り・まだ出していない変更の手直し）は `{ "visible": false }` だけ。
2. 版ごと：`prepare` が断片を種類ごとに集めて `releases/<版>.json` を作り、断片を消す。

   ```json
   { "version": "0.1.20", "date": "2026-12-20",
     "title": { "ja": "議事録の画面をすっきりさせ、会話と画面の反応を速くしました", "en": "Tidier meeting notes, and faster conversation and screen response" },
     "sections": [{ "kind": "better", "items": [{ "ja": "…", "en": "…" }] }] }
   ```

   題（`title`）は版を出す人が `--title-ja`・`--title-en` で書く（断片には題を書かない。「。」で終えない。ja は 60 字・en は 100 字まで）。
   見える項目が無ければ `{ "version", "date", "visible": false }`（アプリには「内部の改善」と出る）。

書き忘れと崩れは `tools/lint-release-notes.mjs` が止める（`npm run lint` の `lint:notes` と CI の `check`）。

| 止めること | 条件 |
|---|---|
| 書き忘れ | 製品に入るパス（`src/`・`desktop/`・`build/`・`resources/`・`electron-builder.yml`・`electron.vite.config.ts`・`scripts/release-config.cjs`・`scripts/after-pack.cjs`・`package.json`）を変えたのに、`releases/unreleased/` に新しい断片が無い（CI の範囲：PR は base..head、main は push の範囲）。依存の欄だけの変更（`package.json` の依存の欄と `package-lock.json`）は要らない |
| 形 | 断片と版の原稿の JSON の形・種類・項目の数・日英・1 行・長さ・「。」・ファイル名・コミットや開発の言葉 |
| 版の原稿 | `release/<版>` の枝とタグ（`v<版>`）では `releases/<版>.json` があり、見える版なら題が日英ともある。`releases/unreleased/` が空 |

`node scripts/release-notes.mjs body <版>` は Release の本文（題 → 種類ごとの項目 → `---` → English → `---` → 署名の 1 行）、
`node scripts/release-notes.mjs bundle` は Release の添付 `release-notes.json`（全版の原稿。新しい順）を出す。

## タグを push したあと

`v[0-9]*` のタグを push すると Release ワークフローが動き、次の順に流れる。

1. `check`（windows-latest）: タグと `package.json` の版が同じことと、リリースノートの原稿（`releases/<版>.json`）があることを確かめ、`npm run lint`・`npx vitest run tests/unit tests/renderer`・`npm run build` を流す。
2. `package`（windows-latest と macos-latest）: `npm run dist:win` と `npm run dist:mac` で組み立て、成果物を artifact に上げる。
   Mac のジョブは先に Swift ヘルパー（`desktop/computer/mac`）を `swift test` して `node scripts/build-computer-mac.cjs` で作る（`dist:mac` も同じものを作る）。
3. `release`（ubuntu-latest）: artifact を集め、GitHub Release を下書きではなく公開で作る（名前は「Albireo <版>」）。
   本文はリリースノートの原稿から作り、最後に署名の有無を 1 行で書く（Windows は署名なし。Mac は署名・公証の有無。Mac の成果物を足したときに書き換える）。

Release に載るもの: `Albireo-<版>-win-x64.exe`、`Albireo-<版>-mac-x64.dmg`、`Albireo-<版>-mac-arm64.dmg`、それぞれの `.zip`、`.blockmap`、`latest.yml`、`latest-mac.yml`、`release-notes.json`（全版のリリースノート）。
先行版は、タグに `-` を含むと（`v0.2.0-beta.1` など）prerelease として公開する。
runner は無料枠の hosted runner だけを使う。

## 公開先

`app-update.yml` に焼き込む owner/repo と、ワークフローが Release を作る先は、リポジトリ変数 `ALBIREO_RELEASE_REPOSITORY`（`owner/repo` の形）で決める。
未設定または空なら `tekalu1/albireo`。
手元で組み立てるときは環境変数 `ALBIREO_RELEASE_REPOSITORY` でも渡せる（`scripts/release-config.cjs` が読む）。

## 署名

### Windows

署名なし。

### macOS

次の secrets が揃っていれば署名（Developer ID Application）して公証する。
1 つでも空なら署名も公証もせず、署名なしで組み立てを通す（初回の起動で「開く」の確認が出ることがある）。

| 名前 | 中身 |
|---|---|
| `MAC_CSC_LINK` | Developer ID Application の証明書と秘密鍵を `.p12` に書き出したもの（Base64） |
| `MAC_CSC_KEY_PASSWORD` | `.p12` のパスワード |
| `APPLE_API_KEY` | App Store Connect API キーの `.p8` の中身（ファイルのパスではなく中身） |
| `APPLE_API_KEY_ID` | そのキーの ID |
| `APPLE_API_ISSUER` | Issuer ID |

登録は GitHub CLI で標準入力から行う（値はログやファイルに残さない）。

```bash
base64 -i DeveloperID.p12 | gh secret set MAC_CSC_LINK
gh secret set MAC_CSC_KEY_PASSWORD < password.txt
gh secret set APPLE_API_KEY < AuthKey_XXXXXXXXXX.p8
gh secret set APPLE_API_KEY_ID
gh secret set APPLE_API_ISSUER
```

ワークフローは `MAC_CSC_LINK` を electron-builder が読む `CSC_LINK` に渡し、`APPLE_API_KEY` の中身を runner の一時ファイルに書いて（`umask 077`）`APPLE_API_KEY` のパスとして渡す。一時ファイルは job の最後に消す。
権利（`build/entitlements.mac.plist`）は hardened runtime と JIT・署名なしの実行可能メモリ・環境変数の読み込み・マイク（`device.audio-input`）・Apple Events（`automation.apple-events`。AI エージェントの CLI のサインインでターミナルを開く osascript が、hardened runtime の下で要る）。
画面の収録とアクセシビリティは TCC の権利で、plist のキーは要らない。
マイクと Apple Events の使用目的は `electron-builder.yml` の `extendInfo`（`NSMicrophoneUsageDescription`・`NSAppleEventsUsageDescription`）で Info.plist に入る。

#### PC 操作のヘルパーと TCC の許可

画面の収録・アクセシビリティの許可（TCC）は本体（`dev.albireo.desktop`）に付き、本体が起こす PC 操作のヘルパー（`Contents/Helpers/pleiad-computer-helper`）は本体の許可で動く。
本体とヘルパーの署名（Team ID・hardened runtime）がずれると、設定で許可したのにヘルパーから操作できない・別の主体として扱われる。そのため:

- electron-builder は `mac.binaries` でヘルパーを本体と同じ証明書・`entitlementsInherit` の権利・hardened runtime で署名する。
- ヘルパーには Info.plist（`desktop/computer/mac/Support/pleiad-computer-helper-Info.plist`。`CFBundleIdentifier` は `dev.albireo.desktop.computer-helper`）をリンカーで埋め込み、署名の Identifier を版ごとに変わらない名前にする。
- 設定・オンボーディングの許可の表示は、ヘルパーを 1 回だけ起こして聞いた値（`AXIsProcessTrusted`・`CGPreflightScreenCaptureAccess`）を使う。ヘルパーが無い・答えないときだけ Electron の値に戻す。画面の収録の［許可］はヘルパーから `CGRequestScreenCaptureAccess` を呼んで、システム設定の一覧に Albireo を載せる。

署名のあとは `node scripts/verify-mac-signing.cjs --developer-id <Albireo.app>...` が、`codesign --verify --deep --strict` に加えて、本体・ヘルパー・`Contents/Frameworks` の Helper と Framework・`Contents/Resources` の下のばらの Mach-O（`.node`・dylib・同梱の実行ファイル）が同じ Team ID・hardened runtime・Developer ID・時刻印で揃っていることを確かめる（Team ID や証明書の名前は出さない）。
Release の Mac のジョブは、`CSC_LINK` があるときにこれを走らせ、揃っていなければ止める。

## 自動更新

アプリ（本体）は `electron-updater` で更新を確かめ、見つかった版を裏でダウンロードする（設定にしない・いつもオン。起動の 15 秒後と、起動中は 30 分おきに確かめ、設定の［確認］で手でも確かめられる。間隔は `src/shared/execution-limits.ts` の `STARTUP_CHECK_MS`・`UPDATE_CHECK_INTERVAL_MS` で、Pleiad の PC 版と同じ）。
見つけた版の案内中・ダウンロード中・入れる準備ができた（再起動待ち）間は、間隔が来ても確かめ直さない。
画面はモック（`mockups/update`）と同じく 3 か所に出す。

- 入力欄の上の札：準備できたときだけ［再起動して更新］（1 クリックで再起動して入れる）。AI が作業中に押すと［作業のあとで再起動 ×］に変わり、作業が終わってから自動で再起動する（× で取り消せる）。失敗したら［更新を再試行］。最新・ダウンロード中は何も出さない。
- トレイ（通知領域）のメニューの先頭：同じ操作を 1 つ（準備できた → 再起動して更新／待つ → 作業のあとで再起動（チェック付き）／失敗 → 更新を再試行）。
- 設定の最初の画面のいちばん下の「アップデート」の行：今の版と状態、［確認］［再起動して更新］［取り消す］［再試行］、ダウンロードの進み具合（％と輪）。
  ボタン以外の所を押すと、アップデートの画面が開く（ほかの行と同じく › が付く）。

アップデートの画面（見出しは「アップデート」）は、いちばん上に行と同じ状態と操作、その下に変わること、下に「これまでのバージョン」（版・日付・題の行。押すと開く。10 件ずつ）を出す。

- 新しい版があるとき（ダウンロード中・準備できた）：「0.1.20 で変わること」・題・種類ごとの項目。何版も飛ばしたときは「更新の前に」をまとめて出し、版ごとの題の行を並べる。
- 更新した後（次の更新まで）：「0.1.20 で変わったこと」。前の版は `<userData>/update.json` に残す。最新・確認中・失敗のときは今の版の分。
- 新しい版の原稿は、今の版のアプリには入っていない。更新が見つかったとき、本体がその版の Release の添付
  `https://github.com/<owner>/<repo>/releases/download/v<版>/release-notes.json` を 1 回だけ読み、今の版より新しく見つかった版までの分を `update:state` の `notes` に入れる。
  読めなければ `notes: null` で、画面は「変わることを読み込めませんでした。」と［ページで見る］（その版の Release のページ）。
  今の版とそれより前の版の原稿は、画面が `releases/*.json` を同梱して読む（ネットに出ない）。
- 入力欄の上の札：［再起動して更新］に指を置くと、ほかのボタンと同じ吹き出し（`data-tip`）で新しい版の題を出す。題が読めなければ吹き出しは出さない。トレイは変えない。

Windows の［再起動して更新］は、2026-12-20 に承認された ToBe-A の形で動く。
再起動に入るとキャラが休み、入力欄を閉じていれば吹き出しに「再起動しています…」を出す。
約 1.2 秒後にアプリを閉じ、セットアップの窓を出さずに入れ替え、自動で起動し直す。
消えてから戻るまでは測定環境で約 7.5 秒が目安。従来版からの最初の更新は、従来のアンインストーラーが多数のファイルを退けるため長くかかる。
手動で再起動しても同じ版に戻ったときだけ、次の起動で「アップデートに失敗しました」を 1 回知らせる。
通常の終了時に入れる更新では失敗の印を付けない。キャラがオフのときは吹き出しを出さない。

入れて再起動したあと、最初の起動でキャラの字幕に「{版} にアップデートしました。{題}」を 1 回だけ出す（声では言わない。題が無ければ版だけ。覚え書きは `<userData>/update.json`）。
終了したときにも入れる（`autoInstallOnAppQuit`）。準備できたまま終了すると、次の起動で入っていて字幕が出る。
IPC は `update:state`・`update:check`・`update:download`・`update:install`・`update:cancel`・`update:seen`・`update:notesPage`（Release のページを開く）。
先行版（版に `-` がある）のときだけ、先行版も確かめる（正式版のときは先行版を新しい版とみなさない）。ダウングレードはしない。
開発中（未パッケージ）と `app-update.yml` が無いときは何もしない。

### 署名のない Mac

electron-updater（Squirrel.Mac）は Developer ID Application で署名された Mac でしか入れ替えられない。
署名のない Mac 版（`MAC_CSC_LINK` が未設定のとき）は `mode: 'page'` にし、GitHub の最新リリース（`api.github.com`）を見て、新しい版があれば入力欄の上の札・トレイ・設定に［ダウンロード］を出す。
押すと `https://github.com/<owner>/<repo>/releases/latest` を既定のブラウザーで開く（自分で dmg を入れ直す）。

### 更新を探す先

`app-update.yml`（electron-builder が publish の設定から作る）の owner/repo が更新を探す先。`electron-builder.yml` の publish は `tekalu1/albireo`（`ALBIREO_RELEASE_REPOSITORY` で替えられる）。
GitHub Releases が公開（public）であることが要る。非公開のうちは確かめが失敗し、画面に［更新を再試行］が出る。

## 手元で確かめる

- Windows: `npm run dist:win`（`release/` に `.exe` と `latest.yml` が出る）。
- Mac: `npm run dist:mac`（Mac の上で。Swift ヘルパーを `desktop/computer/mac/dist/pleiad-computer-helper` に作ってから組み立て、`Albireo.app/Contents/Helpers/pleiad-computer-helper` に同梱する。署名の secrets は環境変数 `CSC_LINK`・`CSC_KEY_PASSWORD`・`APPLE_API_KEY`（パス）・`APPLE_API_KEY_ID`・`APPLE_API_ISSUER` で渡す）。
  手元の Mac のキーチェーンにほかの組織の Developer ID の証明書があると、`CSC_LINK` を渡さない組み立てで electron-builder がそれを自動で選んで署名する。署名するときは `CSC_LINK`（または `CSC_NAME`）で証明書を明示し、署名しないときは `CSC_IDENTITY_AUTO_DISCOVERY=false` を付ける。
  組み立てたあとは `node scripts/verify-mac-signing.cjs --developer-id release/mac/Albireo.app release/mac-arm64/Albireo.app` で署名を確かめる（署名なし・ad-hoc の組み立てでは `--developer-id` を外す）。
  Swift ヘルパーだけを試験・組み立てするときは `swift test --package-path desktop/computer/mac` と `node scripts/build-computer-mac.cjs`。
- ワークフロー: `actionlint .github/workflows/release.yml`。
