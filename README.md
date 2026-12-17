# Albireo

[English](README.en.md)

声か文字で話しかけると、AI が PC の作業を代わりにするデスクトップのアプリです。
「AI が作業している間も、人は手を止めなくていい。」AI は話しながら、画面の窓で説明します。

<p>
  <img src="docs/images/panel-light.png" width="280" alt="パネル（ライト）">
  <img src="docs/images/panel-working.png" width="280" alt="ブラウザーを裏で操作しているところ（ライト）">
  <img src="docs/images/panel-dark.png" width="280" alt="ブラウザーを裏で操作しているところ（ダーク）">
</p>

## できること

- 画面の右下に小さな星が常駐し、押すとキャラクター（Albireo）と入力欄のパネルが開きます。声でも文字でも話しかけられます。
- ブラウザーは裏で操作し（agent-browser）、デスクトップのアプリは要素を直接押して操作します。マウスを借りるのは、要素が取れないときだけです。
- 返事はキャラクターの字幕と吹き出しに出ます。調べたものはプレビューの窓に表示します。
- 作業中は止めるボタンで途中から止められます。
- 既定のモデルは Fireworks の Ultra-fast（`deepseek-v4p1-flash-1214-ultrafast`）です。鍵は設定の「秘密情報」に入れます（OS の safeStorage で暗号化して保存します）。
- 新しい版は自動で確かめます（electron-updater）。

<p>
  <img src="docs/images/orb.png" width="280" alt="星と吹き出し">
</p>

## 入れる

[Releases](https://github.com/tekalu1/albireo/releases) から 0.1.0 を取って入れます。

| OS | ファイル |
|---|---|
| Windows 10/11（x64） | `Albireo-0.1.0-win-x64.exe`（インストーラー） |
| macOS（Apple Silicon / Intel） | `Albireo-0.1.0-mac-arm64.dmg` または `Albireo-0.1.0-mac-x64.dmg` |

0.1.0 のビルドは**署名をしていません**（Windows も Mac も）。そのため、最初に開くときに OS が止めます。下の手順で開いてください。

### Windows（SmartScreen の確認）

インストーラーをダブルクリックすると、「Windows によって PC が保護されました」（SmartScreen）の青い画面が出ることがあります。署名のないアプリのためです。

1. 「詳細情報」を押す。
2. 出てきたボタン「実行」を押す。
3. あとはインストーラーの案内に従う。

（英語の画面では **More info** → **Run anyway**。）

### macOS（署名のないアプリを開く）

dmg を開き、Albireo を「アプリケーション」フォルダーへドラッグしてから、Albireo をダブルクリックします。
署名も公証もしていないため、macOS が「開発元を検証できない」と止めます。Apple の案内（[Open a Mac app from an unidentified developer](https://support.apple.com/en-us/102445)）に沿って、次の手順で開きます（macOS Catalina 以降。今の macOS も同じです）。

1. 一度 Albireo を開こうとする（止められて閉じる）。
2. 「システム設定」を開く。
3. 「プライバシーとセキュリティ」を押し、下へスクロールして「このまま開く」を押す。
4. 確認の画面が出るので、「開く」を押す。

これで、そのアプリは安全性の設定の例外として覚えられ、次からは普通に開けます。
最近の macOS（15 Sequoia 以降）では、右クリックして「開く」の近道は Apple の案内から外れています。「このまま開く」を使ってください。

心配なときは、ソースから自分で組み立てることもできます（下の「ソースから動かす」）。

## 使い方（最小限）

1. Albireo を起動する。画面の右下に星が出ます。
2. 星を押す。パネルが開き、キャラクターと入力欄が出ます。
3. 入力欄に頼みを書いて Enter を押す（マイクを押して話してもよい。初めにマイクの許可を聞かれます）。
   例：「ブラウザーで来週の火曜日の予定を調べて」「メモ帳に今の日付を書いて」
4. AI はブラウザーやアプリを操作し、字幕と吹き出しで説明します。調べたものはプレビューの窓に出ます。
5. 設定（パネルの右上のレバーのボタン）で、API の鍵（Fireworks など）・モデル・音声・アップデートを変えられます。

## ソースから動かす

Windows 10/11、Node.js 22.16 以降が要ります。Mac でパッケージを作るときは macOS 14 以降と Swift の道具立てが要ります。

```bash
npm ci
npm run dev        # 開発版（右下に星が出る。押すとパネルが開く）
```

| コマンド | すること |
|---|---|
| `npm run dev` | 開発版を起動する（画面は書き換えるとすぐ反映） |
| `npm run build` | `out/` に組み立てる |
| `npm start` | 組み立てたものを起動する |
| `npm run lint` | 見た目の決まり（`tools/lint-ui.py`）・公開前の検査（`tools/lint-publish.py`）・魔法の数の検査・型の検査 |
| `npm test` | 単体試験（vitest） |
| `npm run test:smoke` | 組み立てたものを起動し、星 → パネル → 入力 → 返事を画面写しで確かめる（画面写しは `docs/shots/smoke/` に出る。commit しない） |
| `npm run dist:win` | Windows のインストーラーを作る（`release/` に `.exe` と `latest.yml`） |
| `npm run dist:mac` | Mac の dmg と zip を作る（`release/` に `.dmg`・`.zip`・`latest-mac.yml`） |

開発版だけ、鍵を環境変数（例：`FIREWORKS_API_KEY`）からも読みます。

## 文書

- [docs/releases.md](docs/releases.md)：リリースの仕方・署名・自動更新
- [docs/brand-icons.md](docs/brand-icons.md)：アイコンの出典
- [README.en.md](README.en.md)：English

## ライセンス

[Apache License 2.0](LICENSE)。

Albireo は、同じ作者の [Pleiad](https://github.com/OzEngineJP/pleiad)（Copyright 2026 tekalu、Apache License 2.0）のコードを流用して作っています。写しは `src/pleiad/` にあり、Mac の PC 操作のヘルパーなどは Pleiad のファイルに手を入れて使っています。著作権と第三者の表示は [NOTICE](NOTICE) にあります。
