# Albireo

声か文字で話しかけると、AI が PC の作業を代わりにするデスクトップのアプリです。
「AI が作業している間も、人は手を止めなくていい。」AI は話しながら、画面の窓で説明します。

- 画面の右下に小さな星が常駐し、押すとキャラクター（Albireo）と入力欄が開きます。
- ブラウザーは裏で、デスクトップのアプリは要素を直接押して操作します。マウスを借りるのは、要素が取れないときだけです。
- 既定のモデルは Fireworks の Ultra-fast（`deepseek-v4p1-flash-1214-ultrafast`）です。

## 流用元

Albireo は [Pleiad](https://github.com/OzEngineJP/pleiad)（Copyright 2026 tekalu、Apache License 2.0）のコードを流用して作っています。
computer use・ブラウザー操作・エージェントの実行・通話（文字起こしと読み上げ）・プレビューの窓が、Pleiad から来ています。
Mac の PC 操作では、Pleiad の Swift ヘルパー（`desktop/computer/mac/`。元は Pleiad の `desktop/computer/mac/`）と Node の橋渡し（`src/main/computer/platform/darwin/` の `mac*.cjs`・`errors.cjs`・`capture.cjs`・`displays.cjs`・`process.cjs`。元は Pleiad の `desktop/computer/`）を流用し、Albireo の Desktop の型に合わせるアダプターとアクセシビリティの要素操作を足しています。組み立ては `scripts/build-computer-mac.cjs`（元は Pleiad の同名のファイル）です。持ってきたファイルの著作権表示はそのまま残しています。
ライセンスは [LICENSE](LICENSE)（Apache-2.0）、著作権と第三者の表示は [NOTICE](NOTICE) にあります。

## 動かす

Windows 10/11、Node.js 22.16 以降が要ります。

```bash
npm install
npm run dev        # 開発版（右下に星が出る。押すとパネルが開く）
```

| コマンド | すること |
|---|---|
| `npm run dev` | 開発版を起動する（画面は書き換えるとすぐ反映） |
| `npm run build` | `out/` に組み立てる |
| `npm start` | 組み立てたものを起動する |
| `npm run lint` | 見た目の決まり（`tools/lint-ui.py`）と型の検査 |
| `npm test` | 単体試験（vitest） |
| `npm run test:smoke` | 組み立てたものを起動し、星 → パネル → 入力 → 返事を画面写しで確かめる（`docs/shots/smoke/`） |
| `npm run dist:win` | Windows のインストーラーを作る |
| `npm run dist:mac` | Mac の dmg と zip を作る（macOS 14 以降の Mac で。Swift ヘルパーも作る） |

鍵（Fireworks の API キーなど）は、設定の「秘密情報」に入れると OS の safeStorage で暗号化して保存します。
開発版だけ、環境変数（例：`FIREWORKS_API_KEY`）からも読みます。

## 文書

- [docs/requirements.md](docs/requirements.md)：要件の台帳（正本）
- [docs/plan.md](docs/plan.md)：作業の分け方と既定
- [docs/ui-rules.md](docs/ui-rules.md)：見た目と言葉の決まり

## ライセンス

Apache License 2.0。Pleiad の名前とロゴは含みません。
