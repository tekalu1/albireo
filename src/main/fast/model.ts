// 手元で動かす決定モデルの定義。URL・大きさ・sha256 はこの 1 か所だけを直す。
// いまの値は実行系の実測が終わるまでの置き場（大きさは約 3 GB）。実物が決まったら files・bytes・sha256・url をそろえる。
import type { Model } from '../voice/model-download';

/** 画面の「約 3 GB」。1 GB = 10^9 byte（声のモデルの表示と同じ） */
export const FAST_BYTES = 3e9;

export const FAST_MODEL: Model = {
  dirName: 'decider-flash-v1.2',
  files: [{
    file: 'decider-flash-v1.2.gguf',
    bytes: FAST_BYTES,
    sha256: '',
    url: '',
  }],
};
