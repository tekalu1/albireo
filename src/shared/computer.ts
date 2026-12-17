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

export type ComputerInvoke = {
  /** 人が「止める」を押した（マウスを借りている最中も、すぐ返す） */
  'computer:stop': { req: void; res: void };
};

export type ComputerEvents = {
  /** 光の枠・AI のカーソルを出す／消す（null） */
  'computer:mark': OperateMark | null;
  /**
   * マウスを借りる知らせ（countdown 秒数え、then 借りる。returned で返した）。
   * yielded は人がマウスを動かしたので返した（作業は続く）。手が止まったら again の countdown から借り直す
   */
  'computer:borrow': { phase: 'countdown' | 'borrowing' | 'yielded' | 'returned' | 'cancelled'; seconds?: number; again?: boolean };
};
