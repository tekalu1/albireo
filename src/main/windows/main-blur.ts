// ほかのアプリへ移ったとき（メインの窓の焦点が外れたとき）にどうするか。electron に触れない（tests/unit/main/main-blur.test.ts）。持ち主：単位 A。
// 承認済み 2026-12-18（mockups/albireo-movable-ux.html の P1）：
//   開いた画面のまま、ほかのアプリを押したら星へ畳む。ピン留めの間は前に残す。
//   設定の板が開いている・入力欄に書きかけがあるときは畳まずに後ろへ回す（作業を消さない）。
//   AI 自身の操作（PC 操作・マウスを借りる）で焦点が外れたときは畳まない。
import type { MainWindowMode } from '@shared/app';

export type BlurInput = {
  mode: MainWindowMode;
  /** 最前面に置く（ピン留め）。Albireo を終えるまで覚える */
  pinned: boolean;
  /** 設定の板が開いている */
  sheetOpen: boolean;
  /** 入力欄（頼み・ログインの欄）に書きかけがある */
  draft: boolean;
  /** AI が PC を操作している途中（その直後の少しの間を含む） */
  aiActive: boolean;
};

/** raise：最前面を取り直す／behind：最前面を外して後ろへ回す／collapse：星へ畳む */
export type BlurAction = 'raise' | 'behind' | 'collapse';

export function blurAction(i: BlurInput): BlurAction {
  if (i.mode !== 'panel') return 'raise';
  if (i.aiActive || i.pinned) return 'raise';
  if (i.sheetOpen || i.draft) return 'behind';
  return 'collapse';
}
