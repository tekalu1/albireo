// 単位 C（PC 操作）の型と IPC。持ち主：単位 C。
// 3 段：1. ブラウザーは裏で（DOM・CDP） 2. アプリは要素で直接（Windows UIA / Mac AX） 3. 本物のマウスは人が手を止めた隙だけ借りる。
// 要素が取れる所は画像を送らずに一覧と番号で答えさせる。座標は要素が取れないときだけ（0〜1000 の正規化）。

export type OperateLayer = 'browser' | 'element' | 'mouse';

export interface UiElement {
  /** モデルに見せる番号 */
  n: number;
  role: string;
  name: string;
  /** 画面の画素での矩形 */
  rect: { x: number; y: number; w: number; h: number };
  /** UIA の Invoke・Toggle などで直接押せるか */
  actionable: boolean;
}

/** AI がいまどこを触っているか（画面の上の光の枠と AI のカーソル。overlay の窓が描く） */
export interface OperateMark {
  layer: OperateLayer;
  rect?: { x: number; y: number; w: number; h: number };
  label?: string;
}

/** 人に頼んでいる欄（吹き出し・パネル）。承認済み 2026-12-17 の 03-login・04-captcha */
export type ComputerAsk =
  /** ロボットの確認を人に渡した。message は AI の頼みの一文（字幕に出す） */
  | { kind: 'handoff'; message: string }
  /** ログイン情報の入力を頼んだ。user は預けてあるユーザー名（入れ直しのとき）。failed は前の入力でログインできなかった */
  | { kind: 'login'; site: string; user?: string; failed?: boolean };

/** 頼みへの答え。値（パスワード）は本体の中で保存するだけで、AI には返さない */
export type ComputerAnswer =
  | { kind: 'handoff' }
  | { kind: 'login'; cancel: true }
  | { kind: 'login'; user: string; password: string };

/**
 * 画面の書き込みの 8 色。Pleiad のプレビューの書き込み（src/pleiad/web/ui/preview/ink.ts の INK_COLORS）と同じ名前と順。
 * 色の値はトークン（src/renderer/foundation/tokens.css の --c-mk-*）に置く
 */
export const SCREEN_COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'ink'] as const;
export type ScreenColor = typeof SCREEN_COLORS[number];
/** point は線を描かない指差しの置き場所（声の [[point:N]] で指す所） */
export const SCREEN_SHAPES = ['pencil', 'rect', 'circle', 'arrow', 'underline', 'comment', 'point'] as const;
export type ScreenShape = typeof SCREEN_SHAPES[number];

/** AI が画面に描く印。座標はオーバーレイの窓（そのディスプレイ）の DIP（左上が 0,0） */
export interface ScreenMark {
  shape: ScreenShape;
  color: ScreenColor;
  x: number;
  y: number;
  /** rect・circle・underline の幅と高さ */
  w?: number;
  h?: number;
  /** arrow の終わりの点 */
  x2?: number;
  y2?: number;
  /** pencil の折れ線 */
  points?: [number, number][];
  /** 図形に添える短い文（comment は札の本文） */
  label?: string;
}

/** 画面と送信する絵に残す人の書き込みの上限 */
export const INK_LIMIT = 200;

/** 人の描き足し（えんぴつの線・四角・コメントの札）。座標はオーバーレイの窓の DIP。comment の x・y は指す点 */
export type ScreenInk =
  | { t: 'line'; c: ScreenColor; pts: number[][] }
  | { t: 'rect'; c: ScreenColor; x: number; y: number; w: number; h: number }
  | { t: 'comment'; c: ScreenColor; x: number; y: number; text: string };

/** パレットの道具。pass は下のアプリを操作する（クリックを通す）、pencil・rect・comment は人が描き足す */
export type BoardMode = 'pass' | 'pencil' | 'rect' | 'comment';

/** 画面の一時ホワイトボードの様子（overlay の窓が描く） */
export interface ScreenBoard {
  ai: ScreenMark[];
  /** ラベルが避ける文字や線の位置。画像自体は含めない */
  detail?: import('./screen-detail').ScreenDetail;
  human: ScreenInk[];
  mode: BoardMode;
  color: ScreenColor;
  /** 書き込みを一時的に退けている（👁） */
  hidden: boolean;
  /** 上のパレットを出す（AI の書き込みがある・人が描いている） */
  palette: boolean;
  /** 声で今指している AI の印（1 始まり）。null・省略は指していない */
  activeIndex?: number | null;
}

export type ComputerInvoke = {
  /** 人が「止める」を押した（マウスを借りている最中も、すぐ返す） */
  'computer:stop': { req: import('./agent').StopSource | void; res: void };
  /** 頼みに答えた（［終わった］・［保存］・［やめる］）。ok=false は保存できなかった（欄を残す） */
  'computer:answer': { req: ComputerAnswer; res: { ok: boolean } };
  /** オーバーレイ: ポインターがパレットの上に入った・出た（クリックを通すかを切り替える） */
  'computer:boardHover': { req: { over: boolean }; res: void };
  /** オーバーレイ: パレットの道具・色・隠す */
  'computer:boardSet': { req: { mode?: BoardMode; color?: ScreenColor; hidden?: boolean }; res: void };
  /** パネルの「画面に描き込む」: 星のいる画面にパレットを開き、人が白紙から描き始める（既定は pencil） */
  'computer:boardOpen': { req: { mode?: BoardMode } | undefined; res: void };
  /** オーバーレイ: ✖（AI の書き込みと人の下書きを全部消してパレットを閉じる。直前の全部は boardRestore で戻せる） */
  'computer:boardClear': { req: void; res: boolean };
  /** オーバーレイ: 削除・閉じるの元に戻すが開いている間は窓を畳まない（閉じたら直前の全部も捨てる） */
  'computer:boardUndoState': { req: { open: boolean }; res: void };
  /** オーバーレイ: ✖で消す直前の AI・人の書き込みと道具を戻し、絵の合成が終わっていなかった場合だけ写しを返す */
  'computer:boardRestore': { req: void; res: null | { human: ScreenInk[]; seq: number; shot: Uint8Array | null } };
  /** オーバーレイ: 人が線・枠・コメントを描き終えた（人の描き足しの全部）。画面の写し（PNG。オーバーレイは写らない）を返す。seq は合成の番号 */
  'computer:boardInk': { req: { human: ScreenInk[] }; res: { seq: number; shot: Uint8Array | null } };
  /** オーバーレイ: 写しに線を焼き込んだ PNG と縮み絵。次の発話・送信に添える（古い seq は捨てる） */
  'computer:boardPicture': { req: { seq: number; png: Uint8Array; thumb?: Uint8Array }; res: void };
  /** オーバーレイ: 「パネルで送る」。下を操作に戻してパネルを開く */
  'computer:boardSend': { req: void; res: void };
};

export type ComputerEvents = {
  /** 光の枠・AI のカーソルを出す／消す（null） */
  'computer:mark': OperateMark | null;
  /**
   * マウスを借りる知らせ（borrowing ですぐ借りる。数えない。returned で作業の終わりに返した）。
   * yielded は人がマウスを動かしたので返した（作業は続く）。手が止まったら again の borrowing で借り直す
   */
  'computer:borrow': { phase: 'borrowing' | 'yielded' | 'returned'; again?: boolean };
  /** 人に頼む欄を出す（null で閉じる） */
  'computer:ask': ComputerAsk | null;
  /** 画面の書き込みの様子（overlay の窓へ） */
  'computer:board': ScreenBoard;
  /** 描く間の Esc（選んでいる書き込みを外すか、選んでいなければ下を操作へ戻す。overlay の窓へ） */
  'computer:boardEscape': null;
  /** AI の指差し（AI のカーソルと光の枠を滑らせ、しばらくして消える）。null で消す。座標はオーバーレイの窓の DIP */
  'computer:point': { x: number; y: number; w: number; h: number; label?: string; bare?: boolean; spot?: boolean } | null;
  /** 星の目線（-1〜1。右・下が正）。AI が指した・描いた所の向き。null で正面に戻す（主の窓へ） */
  'computer:look': { x: number; y: number } | null;
};
