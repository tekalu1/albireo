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
/**
 * プレビューの窓に出したファイルの変化を、まとめてから知らせる幅。同じファイルへの連続の書き込みは 1 回にまとめる。
 * Pleiad の core/page-watch.mjs の DEBOUNCE_MS（250）と同じ。写しの src/pleiad/core/page-watch.mjs が使う
 */
export const DEBOUNCE_MS = limit('DEBOUNCE_MS', 250, {
  protects: 'AI が絵やファイルを何度かに分けて書くとき、書き込みのたびにプレビューを読み直さないこと',
  shown: false, lastResort: false,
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
/**
 * 1 回の要求に載せる画像の合計（base64 にする前のバイト数）。新しい画像から残し、古いものは文に替える（最新の 1 枚は必ず残す）。
 * Pleiad Agent の src/execution-limits.mjs の IMAGE_TOTAL_BYTES（4 MiB）に合わせた。API の鍵で動く AI（pleiad.ts）が使う
 */
export const IMAGE_TOTAL_BYTES = limit('IMAGE_TOTAL_BYTES', 4 * 1024 * 1024, {
  protects: 'PC 操作の長い回で、前の画面の写しを毎回送り直して要求が接続先の大きさの上限まで膨らまないこと',
  shown: false, lastResort: false,
});

// 引き継ぎ（AI の会話を続けられないとき、新しい会話にそれまでの記録を渡す。src/main/agents/native.ts）の大きさ。
// 4 つとも Pleiad の core/conversations.mjs の引き継ぎ（名前は付いていない）に合わせた。記録の全体は thread.jsonl にあり、AI はそれを読める

/** 記録の JSON をそのまま渡す長さ（字）。超えたら、人の発言の抜き出しと直近のやりとりに畳む */
export const HANDOFF_FULL_CHARS = limit('HANDOFF_FULL_CHARS', 60_000, {
  protects: '長い会話を引き継ぐとき、記録の全文を毎回の最初の発言に入れて要求が膨らまないこと',
  shown: false, lastResort: false,
});
/** 畳んだときに並べる人の発言の合計（字） */
export const HANDOFF_INSTRUCTIONS_CHARS = limit('HANDOFF_INSTRUCTIONS_CHARS', 20_000, {
  protects: '畳んだ引き継ぎでも、人の発言の抜き出しだけで要求が膨らまないこと',
  shown: false, lastResort: false,
});
/** 畳んだときに並べる直近のやりとりの件数 */
export const HANDOFF_RECENT_MESSAGES = limit('HANDOFF_RECENT_MESSAGES', 12, {
  protects: '畳んだ引き継ぎで、直近のやりとりを並べ過ぎないこと',
  shown: false, lastResort: false,
});
/** 畳んだときの直近のやりとり 1 件の長さ（字） */
export const HANDOFF_MESSAGE_CHARS = limit('HANDOFF_MESSAGE_CHARS', 2_500, {
  protects: '畳んだ引き継ぎで、長い返事 1 件が要求を膨らませないこと',
  shown: false, lastResort: false,
});
