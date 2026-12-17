# リリース

Windows と Mac の版は、GitHub のタグを push すると GitHub Actions（`.github/workflows/release.yml`）が組み立てて GitHub Release に載せる。
Windows は x64 の NSIS インストーラー（`.exe`）だけ。
Mac は Intel（x64）と Apple Silicon（arm64）の `.dmg` と `.zip`（`.zip` は自動更新に使う）。

## 版を上げる

版はパッチを 1 つ上げる（`0.1.0` → `0.1.1`）。
版を上げる道具は `scripts/release.mjs` の 1 本だけ。

1. main で `node scripts/release.mjs --dry-run` を流し、上がる版と作るタグ（`v0.1.1`）を確かめる。
2. `node scripts/release.mjs` で `package.json` と `package-lock.json` の版を上げ、コミット（`R: 版を 0.1.1 にする`）と注釈付きタグ（`v0.1.1`）を作る。
3. 人の指示で push する。手で送るなら `git push --atomic origin HEAD refs/tags/v0.1.1`（main とタグを一緒に送る）。
   2 と 3 を一度に行うときは `node scripts/release.mjs --push`（版を上げてコミットとタグを作り、そのまま送る）。

作業ツリーに未コミットの変更があるとき、main 以外の枝のとき、同じタグがあるときは止まる。
`--push` を付けなければ送らない。

## タグを push したあと

`v[0-9]*` のタグを push すると Release ワークフローが動き、次の順に流れる。

1. `check`（windows-latest）: タグと `package.json` の版が同じことを確かめ、`npm run lint`・`npx vitest run tests/unit`・`npm run build` を流す。
2. `package`（windows-latest と macos-latest）: `npm run dist:win` と `npm run dist:mac` で組み立て、成果物を artifact に上げる。
   Mac のジョブは先に Swift ヘルパー（`desktop/computer/mac`）を `swift test` して `node scripts/build-computer-mac.cjs` で作る（`dist:mac` も同じものを作る）。
3. `release`（ubuntu-latest）: artifact を集め、GitHub Release を下書きではなく公開で作る。
   本文に署名の有無を書く（Windows は署名なし。Mac は署名・公証の有無）。

Release に載るもの: `Albireo-<版>-win-x64.exe`、`Albireo-<版>-mac-x64.dmg`、`Albireo-<版>-mac-arm64.dmg`、それぞれの `.zip`、`.blockmap`、`latest.yml`、`latest-mac.yml`。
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
権利（`build/entitlements.mac.plist`）は hardened runtime と JIT・署名なしの実行可能メモリ・環境変数の読み込み・マイク（`device.audio-input`）。
画面の収録とアクセシビリティは TCC の権利で、plist のキーは要らない。
マイクの使用目的は `electron-builder.yml` の `extendInfo`（`NSMicrophoneUsageDescription`）で Info.plist に入る。

## 自動更新

アプリ（本体）は `electron-updater` で更新を確かめ、見つかった版を裏でダウンロードする（設定にしない・いつもオン。起動の 3 秒後に 1 回確かめ、設定の［確認］で手でも確かめられる）。
画面はモック（`mockups/update`）と同じく 3 か所に出す。

- パネルの見出し：準備できたときだけ［再起動して更新］（1 クリックで再起動して入れる）。AI が作業中に押すと［作業のあとで再起動 ×］に変わり、作業が終わってから自動で再起動する（× で取り消せる）。失敗したら［更新を再試行］。最新・ダウンロード中は何も出さない。
- トレイ（通知領域）のメニューの先頭：同じ操作を 1 つ（準備できた → 再起動して更新／待つ → 作業のあとで再起動（チェック付き）／失敗 → 更新を再試行）。
- 設定の最初の画面のいちばん下の「アップデート」の行：今の版と状態、［確認］［再起動して更新］［取り消す］［再試行］、ダウンロードの進み具合（％と輪）。

入れて再起動したあと、最初の起動でキャラの字幕に「{版} にアップデートしました」を 1 回だけ出す（声では言わない。覚え書きは `<userData>/update.json`）。
終了したときにも入れる（`autoInstallOnAppQuit`）。準備できたまま終了すると、次の起動で入っていて字幕が出る。
IPC は `update:state`・`update:check`・`update:download`・`update:install`・`update:cancel`・`update:seen`。
先行版（版に `-` がある）のときだけ、先行版も確かめる（正式版のときは先行版を新しい版とみなさない）。ダウングレードはしない。
開発中（未パッケージ）と `app-update.yml` が無いときは何もしない。

### 署名のない Mac

electron-updater（Squirrel.Mac）は Developer ID Application で署名された Mac でしか入れ替えられない。
署名のない Mac 版（`MAC_CSC_LINK` が未設定のとき）は `mode: 'page'` にし、GitHub の最新リリース（`api.github.com`）を見て、新しい版があればパネルの見出し・トレイ・設定に［ダウンロード］を出す。
押すと `https://github.com/<owner>/<repo>/releases/latest` を既定のブラウザーで開く（自分で dmg を入れ直す）。

### 更新を探す先

`app-update.yml`（electron-builder が publish の設定から作る）の owner/repo が更新を探す先。`electron-builder.yml` の publish は `tekalu1/albireo`（`ALBIREO_RELEASE_REPOSITORY` で替えられる）。
GitHub Releases が公開（public）であることが要る。非公開のうちは確かめが失敗し、画面に［更新を再試行］が出る。

## 手元で確かめる

- Windows: `npm run dist:win`（`release/` に `.exe` と `latest.yml` が出る）。
- Mac: `npm run dist:mac`（Mac の上で。Swift ヘルパーを `desktop/computer/mac/dist/pleiad-computer-helper` に作ってから組み立て、`Albireo.app/Contents/Helpers/pleiad-computer-helper` に同梱する。署名の secrets は環境変数 `CSC_LINK`・`CSC_KEY_PASSWORD`・`APPLE_API_KEY`（パス）・`APPLE_API_KEY_ID`・`APPLE_API_ISSUER` で渡す）。
  Swift ヘルパーだけを試験・組み立てするときは `swift test --package-path desktop/computer/mac` と `node scripts/build-computer-mac.cjs`。
- ワークフロー: `actionlint .github/workflows/release.yml`。
