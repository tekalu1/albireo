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

export type ComputerInvoke = {
  /** 人が「止める」を押した（マウスを借りている最中も、すぐ返す） */
  'computer:stop': { req: import('./agent').StopSource | void; res: void };
  /** 頼みに答えた（［終わった］・［保存］・［やめる］）。ok=false は保存できなかった（欄を残す） */
  'computer:answer': { req: ComputerAnswer; res: { ok: boolean } };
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
};
