// Pleiad の core/execution-limits.mjs（8310b603c）の写し。Albireo の構成（src/shared の TypeScript）に合わせ、
// 使う側（main と renderer）の両方から読める場所に置いた。台帳に載せるのは、Albireo で Pleiad の同じ役目の上限があるものだけ。
//
// エージェントの実行を縛る上限（時間・回数・トークン）はここだけで定義し、使う側は import する。
// 各項目は limit(名前, 値, { protects, shown, lastResort }) で書く。
//   protects   … 何を守るか（この上限が無いと何が起きるか）
//   shown      … 本人（走っているエージェント）に見せるか。Albireo には実行の予算を見せる仕組みがまだ無いので、いまは全部 false
//   lastResort … 最後の歯止めか（別の仕組みが先に効き、これは超えたときの最後の止め）
// 台帳の外でこの名前を定義すると tools/lint-magic-numbers.mjs が落とす。ここに無い名前付きの定数（待ち・表示・入力の整形など）は、使う側に置いたままでよい。
// このモジュールは何も import しない（どこからでも読める）。

export interface LimitEntry {
  value: number;
  protects: string;
  shown: boolean;
  lastResort: boolean;
}

/** 名前 → { value, protects, shown, lastResort }（試験と lint が読む） */
export const LEDGER: Record<string, LimitEntry> = {};

function limit(name: string, value: number, { protects, shown, lastResort }: Omit<LimitEntry, 'value'>): number {
  LEDGER[name] = Object.freeze({ value, protects, shown, lastResort });
  return value;
}

// ---- 時間 ----------------------------------------------------------------------------------

/** 鍵・接続先の確認 1 回の上限。Pleiad の core/compat-endpoints.mjs の CHECK_TIMEOUT_MS（20_000。環境変数で変えられる）に合わせた */
export const CHECK_TIMEOUT_MS = limit('CHECK_TIMEOUT_MS', 20_000, {
  protects: '鍵や接続先の確認が応答しないまま、設定画面やオンボーディングの確認が止まらないこと',
  shown: false, lastResort: true,
});

/** 接続の確認に要る出力の上限（OpenAI 互換・Anthropic 互換の 1 トークン） */
export const PROBE_MAX_TOKENS = limit('PROBE_MAX_TOKENS', 1, {
  protects: '接続の確認が、使えるかを調べるだけなのに鍵の使用量を余計に使わないこと',
  shown: false, lastResort: false,
});
/** Responses API の確認に要る出力の上限（OpenAI Responses API の最小値 16） */
export const PROBE_RESPONSES_MAX_TOKENS = limit('PROBE_RESPONSES_MAX_TOKENS', 16, {
  protects: 'Responses API の確認が、使えるかを調べるだけなのに鍵の使用量を余計に使わないこと',
  shown: false, lastResort: false,
});

/** 読み上げ（音声 worker）1 回の上限。Pleiad の core/voice/tts.mjs の SYNTHESIS_TIMEOUT_MS（30_000）に合わせた */
export const SYNTHESIS_TIMEOUT_MS = limit('SYNTHESIS_TIMEOUT_MS', 30_000, {
  protects: '読み上げの合成が応答しないまま、通話がその文を待ち続けないこと',
  shown: false, lastResort: true,
});
/** モデルの取得で、データがこの間届かなければ止める。Pleiad の core/voice/model-download.mjs の STALL_LIMIT_MS（60_000）に合わせた。取得全体の上限は置かない（遅い回線でも進んでいれば続ける） */
export const STALL_LIMIT_MS = limit('STALL_LIMIT_MS', 60_000, {
  protects: 'モデルのダウンロードが、データが届かないまま止まらないこと',
  shown: false, lastResort: true,
});
/** シェルの裏のジョブの上限（止め忘れの保険。run から裏に移ったものも含め、これを過ぎたら止める）。Pleiad の core/execution-limits.mjs の JOB_TIMEOUT_MS（24 時間）に合わせた */
export const JOB_TIMEOUT_MS = limit('JOB_TIMEOUT_MS', 24 * 60 * 60_000, {
  protects: '裏のジョブが終わらないまま残り続けないこと',
  shown: false, lastResort: true,
});
/**
 * 起動してから最初の更新の確認まで。Pleiad の desktop/main.cjs の起動時の確認（setTimeout(auto, 15000)。名前は付いていない）に合わせた。
 * 起動の直後は画面・声・AI の準備と重ならないよう少し置く
 */
export const STARTUP_CHECK_MS = limit('STARTUP_CHECK_MS', 15_000, {
  protects: '起動の直後に、更新の確認とダウンロードが画面・声・AI の準備と重ならないこと',
  shown: false, lastResort: false,
});
/**
 * 起動中に更新を確かめ直す間隔。Pleiad の desktop/main.cjs の起動中の確認（setInterval(auto, 30 * 60 * 1000)。名前は付いていない）に合わせた。
 * 見つけた版の案内中・ダウンロード中・再起動待ちの間は確かめ直さない（src/main/update/flow.ts の auto）
 */
export const UPDATE_CHECK_INTERVAL_MS = limit('UPDATE_CHECK_INTERVAL_MS', 30 * 60_000, {
  protects: '開きっぱなしで使い続けると、起動時の 1 回の確認だけでは新しい版に何日も気付かないこと。短すぎると GitHub に確認を送り過ぎる',
  shown: false, lastResort: false,
});

/**
 * CLI のエージェントのログイン（ブラウザー・端末）が済むのを待つ上限。Pleiad の core/claude-login.mjs・backends/devin.mjs・grok.mjs・
 * opencode.mjs・antigravity-accounts.mjs の LOGIN_TIMEOUT_MS（10 分）に合わせた。設定の［ログイン］（agent:login）が使う
 */
export const LOGIN_TIMEOUT_MS = limit('LOGIN_TIMEOUT_MS', 10 * 60_000, {
  protects: 'ログインを始めたまま人が戻らないとき、CLI の待ち受けと状態の見張りがいつまでも残らないこと',
  shown: false, lastResort: true,
});
/** 決定モデルの判定 1 回の上限。Pleiad の core/delegation-judges.mjs の JUDGE_TIMEOUT_MS（3 秒）に合わせた */
export const JUDGE_TIMEOUT_MS = limit('JUDGE_TIMEOUT_MS', 3_000, {
  protects: '決定モデルが応答しないまま、振り分けや声の区切りの補助判定がいつまでも残らないこと',
  shown: false, lastResort: true,
});
/**
 * プレビューの窓に出したファイルの変化を、まとめてから知らせる幅。同じファイルへの連続の書き込みは 1 回にまとめる。
 * Pleiad の core/page-watch.mjs の DEBOUNCE_MS（250）と同じ。写しの src/pleiad/core/page-watch.mjs が使う
 */
export const DEBOUNCE_MS = limit('DEBOUNCE_MS', 250, {
  protects: 'AI が絵やファイルを何度かに分けて書くとき、書き込みのたびにプレビューを読み直さないこと',
  shown: false, lastResort: false,
});

/**
 * 本体が AI の座標操作を断るか決めるときに、メインの画面（renderer）へ見えている部品の四角を聞く、その答えを待つ上限。
 * 答えが無い（画面が止まっている・読み込み中）ときは、星と開いたパネルの四角だけで判定する。Pleiad の同じ役目の上限は無い（Albireo 独自の問い合わせ）
 */
export const MAIN_PARTS_ASK_MS = limit('MAIN_PARTS_ASK_MS', 300, {
  protects: '画面が答えないまま、AI の座標操作の判定（Albireo 自身の窓を操作しない）が止まらないこと',
  shown: false, lastResort: true,
});

// ---- 大きさ --------------------------------------------------------------------------------

/** プレビューの窓に出したファイルの変化の見張りで、fs.watch を張るフォルダーの数の上限（超えたら古いものから外す）。Pleiad の core/page-watch.mjs の MAX_WATCHED_DIRS（150）と同じ */
export const MAX_WATCHED_DIRS = limit('MAX_WATCHED_DIRS', 150, {
  protects: 'タブを開き続けても、フォルダーの見張り（OS の資源）が増え続けないこと',
  shown: false, lastResort: true,
});
/** 同じ見張りで追うファイル・フォルダーの数の上限（超えたら古いものから外す）。Pleiad の core/page-watch.mjs の MAX_TRACKED（600）と同じ */
export const MAX_TRACKED = limit('MAX_TRACKED', 600, {
  protects: '閉じたタブの見張りが残っても、追う対象が増え続けないこと',
  shown: false, lastResort: true,
});
// context-rebuild.mjs の oneLine(JSON.stringify(call.input), 200) に合わせる。
export const HANDOFF_INPUT_CHARS = limit('HANDOFF_INPUT_CHARS', 200, {
  protects: '引き継ぎでドラッグの軌跡が座標の途中で切れないこと',
  shown: false, lastResort: false,
});
// 要求に載せる会話の画像は最新の 1 枚だけ。
export const REQUEST_IMAGES = limit('REQUEST_IMAGES', 1, {
  protects: 'PC 操作の長い回で、前の画面の写しを毎回送り直して要求が接続先の大きさの上限まで膨らまないこと',
  shown: false, lastResort: false,
});

// ---- トークン（自動圧縮） --------------------------------------------------------------------

/**
 * 会話を離れた後の自動の圧縮の対象にする最小の大きさ（トークン）。Pleiad の core/execution-limits.mjs の COMPACTION_MIN_TOKENS（150_000）と同じ。
 * 大きさは接続先が返した、直前の要求の文脈のトークン数（src/main/agents/compaction.ts）
 */
export const COMPACTION_MIN_TOKENS = limit('COMPACTION_MIN_TOKENS', 150_000, {
  protects: '小さい会話を圧縮して、要約の分だけ損をしないこと（離れた後の自動の圧縮は、これを超えた会話だけ）',
  shown: false, lastResort: false,
});

/**
 * 続けている会話の文脈を組み立て直す位置（トークン）。Pleiad の core/execution-limits.mjs の BOT_REBUILD_TOKENS（200_000）と同じ。
 * Pleiad では bot（とルーティン）の、続けて動く会話に使う。Albireo の会話は 1 本を続けて使うので、同じ位置を使う
 * （回の頭で、結んだ AI の会話の直前の文脈がこれ以上なら、会話を続けず記録から組み立て直した新しい会話で始める。native.ts の plan）
 */
export const BOT_REBUILD_TOKENS = limit('BOT_REBUILD_TOKENS', 200_000, {
  protects: '続けて使う会話の文脈（画面の写しの分も含む）が育ちすぎて、1 回の往復が遅くなり続けないこと（回の頭で組み立て直す）',
  shown: false, lastResort: false,
});

/**
 * 会話を離れてから自動の圧縮を走らせるまでの待ち（Claude Code の会話）。Pleiad の core/backends/agents.mjs の idleCompaction（claude 50 分）と同じ。
 * 人が続けて話している間は圧縮しない（新しい回が始まれば予約を取り消す）
 */
export const IDLE_COMPACTION_CLAUDE_MS = limit('IDLE_COMPACTION_CLAUDE_MS', 50 * 60_000, {
  protects: '話している最中の会話を圧縮して、直近の細かい作業の記録を要約に替えてしまわないこと',
  shown: false, lastResort: false,
});

/** 同じ待ち（Pleiad Agent の会話）。Pleiad の idleCompaction（pleiad-agent 25 分）と同じ */
export const IDLE_COMPACTION_AGENT_MS = limit('IDLE_COMPACTION_AGENT_MS', 25 * 60_000, {
  protects: '話している最中の会話を圧縮して、直近の細かい作業の記録を要約に替えてしまわないこと',
  shown: false, lastResort: false,
});

// ---- 議事録（Issue #12） ----------------------------------------------------------------------

/**
 * 議事録の録音を、声が届かないまま続けられる長さ。これを超えたら止めて、そこまでのノートを保存する。
 * 録音の長さそのもの（1 回・1 日）には上限を置かない（長い会議を途中で切らない）。Pleiad の 1 回 180 分・1 日 360 分の上限の代わり。
 * 止める前に、無音が 15 分続いた時点から 5 分ごとに知らせる（src/main/notes/silence.ts）
 */
export const NOTES_SILENCE_STOP_MS = limit('NOTES_SILENCE_STOP_MS', 30 * 60_000, {
  protects: '止め忘れた録音（会議が終わって誰も話していない）が、文字起こしと PC の資源を使い続けないこと',
  shown: false, lastResort: true,
});
/** 1 つのノートで要約を作れる回数。Pleiad の NOTES_SUMMARY_PER_CONNECTION（10）に合わせた */
export const NOTES_SUMMARY_PER_NOTE = limit('NOTES_SUMMARY_PER_NOTE', 10, {
  protects: '作り直しを続けて、要約の費用が青天井にならないこと',
  shown: false, lastResort: true,
});
/**
 * 長い会議の要約を分けて作るときの、部分の数の上限（部分ごとに 1 回呼び、最後にまとめる 1 回を足す）。
 * 部分が多すぎるときは、1 つの部分を大きくして数をこれに収める
 */
export const NOTES_SUMMARY_PARTS = limit('NOTES_SUMMARY_PARTS', 24, {
  protects: 'とても長いノートの要約で、接続先の AI を呼ぶ回数が青天井にならないこと',
  shown: false, lastResort: true,
});
/** 要約 1 回（分けて作るときは部分 1 つ・まとめ 1 回ごと）の上限。Pleiad の core/execution-limits.mjs の INTERNAL_TIMEOUT_MS（10 分。要約の内部呼び出しの上限）に合わせた */
export const NOTES_SUMMARY_TIMEOUT_MS = limit('NOTES_SUMMARY_TIMEOUT_MS', 10 * 60_000, {
  protects: '要約の呼び出しが応答しないまま、「要約を作っています」が終わらないこと',
  shown: false, lastResort: true,
});
/** 声紋の部品とモデルの読み込みの上限。Pleiad の core/voice/voiceprint.mjs の LOAD_LIMIT_MS（10 秒）に合わせた */
export const VOICEPRINT_LOAD_MS = limit('VOICEPRINT_LOAD_MS', 10_000, {
  protects: '遅い PC で声紋の部品の読み込みが終わらず、話者分けが止まったままにならないこと（超えたら分けずに続ける）',
  shown: false, lastResort: true,
});
/** 1 行の声紋取りの上限。Pleiad の EMBED_LIMIT_MS（30 秒）に合わせた */
export const VOICEPRINT_EMBED_MS = limit('VOICEPRINT_EMBED_MS', 30_000, {
  protects: '声紋の部品が固まったまま、話者分けの待ちが積み上がらないこと（超えたら部品を止め、この録音では分けない）',
  shown: false, lastResort: true,
});

// 決定モデルを手元で動かす場合の物理メモリ下限。実測の山は約 5 GiB。OS と文字起こしにも余裕を残す
export const FAST_MIN_RAM = limit('FAST_MIN_RAM', 8 * 1024 ** 3, {
  protects: '物理メモリの少ない端末で決定モデルの取得を始めないこと',
  shown: true, lastResort: false,
});
export const DOWNLOAD_PROGRESS_MS = limit('DOWNLOAD_PROGRESS_MS', 150, {
  protects: '取得中に画面への進捗通知が集中しないこと',
  shown: false, lastResort: false,
});

export const SCREEN_DECISION_TIMEOUT_MS = limit('SCREEN_DECISION_TIMEOUT_MS', 6_000, {
  protects: '画面の条件の判定が応答しないときに待ち続けないこと',
  shown: false, lastResort: true,
});
export const DECISION_RESPONSE_CHARS = limit('DECISION_RESPONSE_CHARS', 64 * 1024, {
  protects: '決定モデルから想定外に長い応答が届いたときに解析しないこと',
  shown: false, lastResort: true,
});

export const FAST_MIN_VRAM = limit('FAST_MIN_VRAM', 4 * 1024 ** 3, {
  protects: '実測で約 3.2 GiB 使う決定モデルを小さな GPU に載せないこと', shown: false, lastResort: true,
});

export const FAST_LOAD_MS = limit('FAST_LOAD_MS', 30000, {
  protects: '決定モデルの起動失敗時に子プロセスを残さないこと', shown: false, lastResort: true,
});

export const FAST_POLL_MS = limit('FAST_POLL_MS', 200, {
  protects: '起動中の決定モデルへの確認が集中しないこと', shown: false, lastResort: true,
});

export const FAST_CONTEXT = limit('FAST_CONTEXT', 1408, {
  protects: '計測時の文脈長とバッチで GPU メモリの使用量を抑えること', shown: false, lastResort: true,
});

export const FAST_THREADS = limit('FAST_THREADS', 16, {
  protects: '決定モデルの補助処理で使うスレッド数を抑えること', shown: false, lastResort: true,
});
