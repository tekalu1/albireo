<h1 align="center">
  <img src="build/icon-512.png" width="104" alt=""><br>
  Albireo
</h1>

<p align="center">声や文字で頼める、デスクトップの小さな星。<br>
  <a href="README.md">English</a>
</p>

<p align="center">
  <a href="https://github.com/tekalu1/albireo/releases"><img src="https://img.shields.io/github/v/release/tekalu1/albireo" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/tekalu1/albireo" alt="License"></a>
</p>

![Albireo の本物の部品で組んだアニメーション（画面の録画ではない。料金のページは各社の本物のページの写しで、文書と Gmail 風のメールは架空のもの）。星に「Notion と Slack と Zoom、チームの分の料金を出して」と頼むと、Albireo が専用の Chrome で料金のページを見て、文書に値段の表を貼り、合計に丸を付けて読み上げ、続けて「billed monthly」に丸を付けて「月払いと年払い、どちらにしますか？」と聞く。人が画面の値段の列を枠で囲んで「年払いで」と答えると、マウスを借りて表を年払いの値段に直す。人が書き続けている間にチームへのメールを下書きし、メモの「3 か月」に丸を付けて、頼まれると 12 か月に直す。待っている区間は 2 倍速で早送りしている](docs/images/demo-ja.webp)

Albireo（アルビレオ）は、Windows と macOS のデスクトップに常駐する AI キャラクターです。
「チームのツールの料金を出して」と頼むと、料金を調べて文書に表を作り、話しながら数字に丸を付けて、決めてほしい所は指して聞いてきます。画面の一部を囲んでひと言で答えたり直してもらったりすることも、メールを任せて自分は書き続けることもでき、Albireo のほうからメモの行に印を付けて、直す前に聞いてくることもあります。

## できること

- **声でも文字でも。** 右下の星にポインターを少し留めると、上に「画面に描き込む」「設定」「休ませる」、左にマイクと入力欄が出ます。星を押すとすぐに文字を打てます。送信は Enter か ↑ ボタンです。星はドラッグで好きな場所に動かせて、ボタンや入力欄は画面の中央に向かって開きます。
- **作業を見守る。** 吹き出しの見出しに作業名と経過時間が出ます。長い作業名はポインターを合わせると全文を読めます。■ で止めて、［続ける］で再開できます。
- **ブラウザーやアプリを操作する。** Albireo は専用ブラウザーで調べ物をしたり、開いているアプリを操作したりできます。マウスを使っているときは、自分で動かせばすぐに操作を引き取れます。
- **直したい場所を示す。** 画面そのものや、画像・文書のプレビューに線やコメントを書き込んで、次の頼みと一緒に送れます。
- **議事録を作る。** マイクと PC の音を録音し、話した人ごとに文字に起こして要約します。
- **レスポンスを速くする。** 仕事の振り分けや、画面の変化と話し終わりの判定を速くできます。

<p align="center">
  <a href="docs/images/screenshot-hover-ja.png"><img src="docs/images/screenshot-hover-ja.png" width="49%" alt="星にポインターを合わせて「持ち物に赤いライトを足して」と入力"></a>
  <a href="docs/images/screenshot-working-ja.png"><img src="docs/images/screenshot-working-ja.png" width="49%" alt="持ち物リストを編集中の吹き出し。見出しに経過時間と停止ボタン"></a>
  <br>
  <a href="docs/images/screenshot-stopped-ja.png"><img src="docs/images/screenshot-stopped-ja.png" width="49%" alt="作業を止めると見出しに「続ける」が表示される"></a>
  <a href="docs/images/screenshot-reply-ja.png"><img src="docs/images/screenshot-reply-ja.png" width="49%" alt="頼みの下に「赤いライトを追加しました。」と返事が出た吹き出し"></a>
</p>

> [!NOTE]
> 0.1 系では画面や操作が変わることがあります。更新履歴は「設定」→「アップデート」で読めます。

## インストール

[最新のリリース](https://github.com/tekalu1/albireo/releases/latest)から、お使いの PC に合うファイルをダウンロードしてください。

- **Windows（x64）** は `-win-x64.exe` で終わるインストーラーを実行します。Windows 版は未署名のため、初回起動時に SmartScreen の警告が出ますが、「詳細情報」→「実行」で開けます。
- **macOS** 版は署名・公証済みです。Apple Silicon なら `-mac-arm64.dmg`、Intel なら `-mac-x64.dmg` を開き、Albireo を「アプリケーション」に移します。PC 操作には macOS 14 以降と「アクセシビリティ」「画面収録」の許可が必要です。

Albireo は新しい版を自動でダウンロードします。準備ができたら、入力欄の上の［再起動して更新］で適用できます。

## 設定

初回は使いたいエージェントを選びます。Claude Code にログイン済みなら、最初から選択されています。あとから星の上の「設定」で変更できます。

- **エージェント** で、ログイン済みの Claude Code や Codex、API キーを使う Pleiad Agent などを選べます。Fireworks では、従量課金のキーなら既定で `deepseek-v4p1-flash-1214-ultrafast` を、Nexus プランのキーなら Nexus のルーターを使います。
- **レスポンスを速くする** は、初期設定でエージェントを接続したあと、または「設定」→「エージェント」で有効にできます。対応する PC にモデルをダウンロードするか、OpenRouter の API キーを使います。
- **秘密情報** で API キーやサイトのログイン情報を管理できます。

## ソースから動かす

Node.js 22.16 以降が必要です。リポジトリのルートで実行します。

```bash
npm ci
npm run dev
```

- `npm run build` でビルドし、`npm start` で起動します。
- `npm run lint` で画面の決まり、公開してはいけない情報、数値の直書き、リリースノート、型を検査します。
- `npm test` で Vitest のテストを実行します。
- ビルド後に `npm run test:smoke` を実行すると、星・入力欄・返事の画像が `docs/shots/smoke/` に残ります。
- Windows では `npm run dist:win`、Mac では `npm run dist:mac` で配布用のファイルを作ります。

## 文書

- [リリース・署名・自動更新](docs/releases.md)
- [画面の決まり](docs/ui-rules.md)
- [アイコンの出典](docs/brand-icons.md)

## セキュリティ

Albireo は API キーとサイトのパスワードを Electron の `safeStorage` で暗号化し、アプリのユーザーデータフォルダーの `secrets.json` に保存します。暗号化できないときは保存しません。

頼みや添付画像、議事録を要約するときの文字起こしは、接続先の AI に送られます。「レスポンスを速くする」で OpenRouter を選ぶと、画面の確認に使う画像も OpenRouter に送られます。

## ライセンス

[Apache License 2.0](LICENSE)。[Pleiad](https://github.com/OzEngineJP/pleiad) 由来のコードを含みます。著作権と第三者の表示は [NOTICE](NOTICE) をご覧ください。
