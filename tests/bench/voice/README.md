# 音声認識の計測ハーネス（issue #13 案 1）

固定の試験セット（正解つきの WAV）で、音声認識モデル・設定ごとに次の数字を測って比べる道具です。

- **日本語 CER**（strict / 許容）・**英語 WER**・**文の完全一致率**
- **1 回の読みの時間**（p50 / p90）と **RTFx**（音の長さ ÷ 読みの時間）
- `--stream` を付けると、アプリの `stt.mjs`（`createTranscriber`）を実時間で通したときの
  **「話し終わり → 確定」までの時間**・**途中表示の回数**・**途中表示が始まるまで**も測る

モデルの当てものは何もしない。変えたら同じセットで測り直し、数字で比べる。

## すぐ試す（合成音声のサンプルセット）

```sh
# 1) サンプルセットを作る（macOS 専用: say と afconvert を使う）
node tests/bench/voice/make-samples.mjs --out temporary/stt-bench/sample-ja-en

# 2) 測る（speech.cpp の実行ファイルは --speech か環境変数 ALBIREO_BENCH_SPEECH で指定）
node tests/bench/voice/run.mjs \
  --set temporary/stt-bench/sample-ja-en \
  --speech /path/to/speech \
  --engine cohere-2.0-q4k-gpu --engine cohere-nano-q8-gpu

# 3) アプリの stt.mjs を通した実時間の計測も足す（ケース数 × 音の長さぶん掛かる）
node tests/bench/voice/run.mjs --set temporary/stt-bench/sample-ja-en --speech /path/to/speech \
  --engine cohere-2.0-q4k-gpu --stream
```

結果は表で出て、`temporary/stt-bench/reports/<日時>/report.md` と `report.json` に残る（`--out` で変えられる）。

**合成音声のサンプルセットは動作確認用**。実マイクより聞き取りやすいので、精度の判断には使わないこと。

## 本番の試験セット（録音）を作る

1. `sets/recorded-template.jsonl` を写して `manifest.jsonl` にする（文は同じでよい。足してもよい）。
2. 同じフォルダーに、`file` の名前で WAV を置く。形は **16kHz・モノラル・16bit PCM**。
   - 録音は QuickTime Player（Mac）やボイス レコーダー（Windows）などで。
   - 変換: `afconvert -f WAVE -d LEI16@16000 -c 1 in.wav out.wav` または
     `ffmpeg -i in.wav -ar 16000 -ac 1 -sample_fmt s16 out.wav`
   - `condition` は自由（`clean` / `noise` / `quiet` / `fast` など）。条件ごとの集計が出る。
3. `--set <そのフォルダー>` で測る。

`manifest.jsonl` の 1 行:

```json
{"id":"ja-issue-clean","lang":"ja","condition":"clean","text":"イシュー13に対応したい","file":"ja-issue-clean.wav"}
```

- `text` は正解の表記。句読点は無くてよい（strict では句読点の違いも誤りに数える。許容では除く）。
- 文は issue #13 の例（イシュー / アルビレオ / 指して）と、よくある頼みを入れてある。

## エンジン（`engines.json`）

`--engine <名前>` で選ぶ。`--list` で一覧。

| 名前 | 中身 |
|---|---|
| `cohere-2.0-q4k-gpu` / `-cpu` | Cohere Transcribe 2.0 Q4_K（speech.cpp、GPU か CPU 4 スレッド） |
| `cohere-nano-q8-gpu` / `-cpu` | Cohere Transcribe 2.0 Nano Q8_0（speech.cpp） |
| `kanaria-gpu` / `-cpu` | Kanaria v1.0 Q8_0（speech.cpp。日本語のみ） |
| `haas-gpu` / `-cpu` | Haas-ja-v1.0 Q8_0（speech.cpp。日本語のみ。`options.keywords` で語彙ヒントを渡せる） |
| `nano-int4-onnx` | 現行の CPU 既定モデル（Cohere Nano int4 ONNX、sherpa-onnx-node） |
| `kanaria-onnx` | Kanaria int8 ONNX（sherpa-onnx-node。前後 320ms の無音を付ける） |

- **speech.cpp**: アプリと同じ `worker`（protocol 4）を子プロセスで動かす。モデルは初回に `speech pull <名前>` で取っておく（例: `speech pull cohere-transcribe-2.0:q4_k`）。実行ファイルは `--speech` か環境変数 `ALBIREO_BENCH_SPEECH`。
- **sherpa-onnx-node**: ONNX モデルのフォルダーを環境変数 `ALBIREO_BENCH_MODELS` からの相対で指す（既定の `engines.json` は `${ALBIREO_BENCH_MODELS}/nano-int4` と `${ALBIREO_BENCH_MODELS}/kanaria-onnx`）。
  - `nano-int4` は `encoder.onnx` / `encoder.onnx.data` / `decoder.onnx` / `decoder.onnx.data` / `tokens.txt` の 5 つ。
  - `kanaria-onnx` は `encoder.q8.onnx` / `decoder.onnx` / `joiner.onnx` / `tokens.txt`（Hugging Face `Parakeet-Inc/kanaria` の `onnx/v1_0`）。
- 自分のエンジンを足すときは `--engines <別の json>` で同じ形のファイルを渡す。`options` は `transcribe` の要求にそのまま乗る（例: Haas の `keywords`、Qwen3-ASR の `prompt`）。

## LLM 後補正と先読み（`correct-...` エンジン）

`engines.json` の `correct-cohere-2.0-q4k-gpu` のように `type: "corrected"` を使うと、STT の確定テキストを小さな LLM に 1 回だけ見せて直す経路（LLM 後補正）を測れる。`--stream` と組むと、無音待ちの間に先読みで直す動きも測れる。

```jsonc
"correct-cohere-2.0-q4k-gpu": {
  "type": "corrected",
  "stt": "cohere-2.0-q4k-gpu",                 // 土台の STT エンジン（同じ engines.json の名前）
  "llm": { "provider": "openai", "baseUrl": "…", "model": "…", "apiKeyEnv": "FIREWORKS_API_KEY", "maxTokens": 128, "timeoutMs": 3000, "reasoningEffort": "none" },
  "context": { "workspace": "albireo（GitHub リポジトリ）", "screen": "issue #13「音声認識の精度を上げる一案」" },
  "hints": ["Albireo", "Pleiad", "イシュー", "アルビレオ", "GitHub", "議事録", "ワークツリー"],
  "speculate": { "afterMs": 350 }              // 無音がこれだけ続いたら最後の途中結果で先読み（声が戻ったら中止）
}
```

- **LLM**: `provider` は `openai`（OpenAI 互換: Fireworks・OpenRouter・OpenAI など）か `anthropic`。`baseUrl` と `model` は `${環境変数:-既定値}` で書ける（既定は Fireworks の Ultra-fast と `FIREWORKS_API_KEY`）。鍵は環境変数から読み、レポートには出さない。Fireworks の既定モデル（deepseek-v4p1-flash）は推論モデルで、`reasoningEffort: "none"` を渡さないと `maxTokens` を全部推論に使って本文が空で返る（実測 2026-12-18）。Nexus プランの鍵では組み込みの既定モデルが 403 になるので、`ALBIREO_BENCH_LLM_MODEL=accounts/fireworks/routers/nexus` のように使えるモデルを渡す。実測では 1 回の中央値 0.9 秒・9 割で 1.5 秒だったので、`timeoutMs` は 3000 にしてある。
- **文脈とヒント**: `context` は短い文字列 3 つまで（会話全体は渡さない）。`hints` は最大 30 語。**空でも動く**。ヒントは「実在する名前の候補」として渡すだけで、「使え」とは指示しない（プロンプトは `correction.mjs`）。
- **歯止め（`guardCorrection`）**: 句読点・空白だけの違いは「同じ」で生の文のまま。生の文と比べて変えすぎ（編集距離 > 60%）・長さが 0.5〜2 倍の外・空なら却下して生の文に戻す。時間切れ・中止・通信エラーも生の文のまま。
- **先読み（`speculate.afterMs`）**: `--stream` のとき、無音が `afterMs`（既定 350ms）続いた時点で最後の途中結果を LLM に投げ始める。声が戻ったら中止（無駄呼びとして数える）。確定した文が先読みした文と同じなら結果をそのまま使い、違えば確定文でやり直す。
- **鍵なしで経路を試す**: `node tests/bench/voice/mock-llm.mjs --port 8787 --delay 250` を別窓で動かし、
  `ALBIREO_BENCH_LLM_URL=http://127.0.0.1:8787/v1 FIREWORKS_API_KEY=dummy` を付けて `run.mjs` を回す（既知の聞き間違いを置換して返す偽 LLM）。

`--stream` の結果に増える数字:

| 数字 | 意味 |
|---|---|
| 補正前 CER / 補正後 CER / 改善 | 生の文と補正後（確定テキスト）の CER の比較 |
| 変更 / 却下 / 失敗 | 採用して文が変わった件数 / 歯止めで生の文に戻した件数 / 時間切れ・中止・エラー |
| LLM p50(ms) | 1 回の後補正の呼び出しの時間の中央値 |
| 確定→送信 p50(ms) | 確定イベントから補正済みテキストが用意できるまで（先読みが効けば 0〜数 ms） |
| 話し終わり→送信 p50(ms) | 最後の声のフレームから補正済みテキストが用意できるまで（無音待ち 600ms を含む） |
| 先読み 発火/無駄/再利用 | 先読みを始めた回数 / 声が戻る・途中結果が変わって中止した回数 / 確定時にそのまま使えた回数 |

## 数字の決め方

- **CER strict**: NFKC・小文字化・空白・句読点・記号（Unicode の P・S）を除く。数字・かな・漢字はそのまま区別する。
- **CER 許容**: strict に加えてカタカナをひらがなにし、長音「ー」を除く（イシュー / いしゅー / いしゅ を同じとみなす）。
- **WER(en)**: 英語の語単位（句読点・記号は空白扱い）。
- 集計は**正解の文字数（語数）で重み付け**（合計の編集距離 ÷ 合計の正解文字数）。短い文が多くても引きずられない。
- CER と完全一致は**日本語のケースだけ**で集計する（英語は WER で見る。日本語のケースが無ければ全ケースで出す）。
- **完全一致**: 許容の正規化で文がそのまま一致した割合（「そのままエージェントに渡せるか」）。
- **p50 / p90**: 1 ケースを `--reps` 回読んだ時間の中央値・90 パーセンタイル（1 回目はウォームアップで数えない）。
- **RTFx**: 音の長さ（ms）÷ p50 の読みの時間（ms）。大きいほど速い。
- **確定まで（`--stream`）**: 最後の声のフレームを受けてから `final` が出るまで（無音待ち 600ms を含む。`stt.mjs` が記録する `speechEndToFinalMs`）。

注意: asr-ja-bench の strict / 表記揺れ許容（jacer）とまったく同じ規則ではない。公開ベンチマークの数字と並べるときは規則の差を意識すること。

## ファイル

| ファイル | 役割 |
|---|---|
| `run.mjs` | CLI（セットを読む・エンジンを回す・集計・レポート） |
| `metrics.mjs` | 正規化・編集距離・CER / WER・集計（純粋な関数。単体テストは `tests/unit/voice/stt-bench.test.ts`） |
| `wav.mjs` | 16kHz モノラル 16bit WAV の読み書き |
| `engines/speechcpp.mjs` | speech.cpp worker（protocol 4）のエンジン |
| `engines/sherpa.mjs` | sherpa-onnx-node のエンジン（cohere-transcribe / transducer） |
| `engines/corrected.mjs` | STT ＋ LLM 後補正の複合エンジン |
| `llm.mjs` | 後補正の LLM 呼び出し（OpenAI 互換 / Anthropic） |
| `correction.mjs` | 後補正のプロンプト・返事の整形・歯止め（ガード） |
| `mock-llm.mjs` | 鍵なしで後補正の経路を試す偽 LLM サーバー |
| `stream.mjs` | アプリの `stt.mjs` を実時間で通す計測（`--stream`。先読みのシミュレーションを含む） |
| `make-samples.mjs` | 合成音声のサンプルセットを作る（macOS） |
| `engines.json` | エンジンの定義 |
| `sets/recorded-template.jsonl` | 録音セットの manifest の雛形 |
