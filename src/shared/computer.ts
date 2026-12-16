// 単位 C（PC 操作）の型と IPC。持ち主：単位 C。
// 3 段：1. ブラウザーは裏で（DOM・CDP） 2. アプリは要素で直接（Windows UIA / Mac AX） 3. 本物のマウスは人が手を止めた隙だけ借りる。
// 要素が取れる所は画像を送らずに一覧と番号で答えさせる。座標は要素が取れないときだけ（0〜1000 の正規化）。

import { DEFAULT_AGENT, NEXUS_MODEL } from './agent';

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
  /** マウスを借りる知らせ（countdown 秒数え、then 借りる。returned で返した） */
  'computer:borrow': { phase: 'countdown' | 'borrowing' | 'returned' | 'cancelled'; seconds?: number };
};

const models = [DEFAULT_AGENT.model, 'accounts/fireworks/models/deepseek-v4p1-flash-1214', NEXUS_MODEL];

// 会話からの PC 操作と、要素番号・座標の判定で共通。やり直すのは推論だけ。
// 接続から本文の読み切りまでを計り、UI Automation や人の操作を待つ時間は含めない。
export function pcModel(signal: AbortSignal, transient: (error: unknown) => boolean, initial = DEFAULT_AGENT.model) {
  let index = models.indexOf(initial);
  if (index < 0) throw new Error('computer.model');
  return async function infer<T>(request: (model: string, attempt: AbortSignal) => Promise<T>): Promise<T> {
    for (;;) {
      signal.throwIfAborted();
      const attempt = AbortSignal.any([signal, AbortSignal.timeout(3500)]);
      try {
        const result = await request(models[index], attempt);
        attempt.throwIfAborted();
        return result;
      } catch (error) {
        signal.throwIfAborted();
        if (index === models.length - 1 || !(attempt.aborted || error instanceof TypeError || transient(error))) throw error;
        index++;
      }
    }
  };
}
