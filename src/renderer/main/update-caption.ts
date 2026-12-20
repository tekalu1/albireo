/** 開いている間は既存の更新表示に任せ、閉じているときだけ吹き出しを出す。 */
export function restartCaption(view: { open: boolean; off: boolean; restarting: boolean }, restarting: boolean) {
  return restarting && !view.restarting && !view.open && !view.off ? 'update.restarting' : null;
}
