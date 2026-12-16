// e2e 用：NODE_OPTIONS=--require=<このファイル> で本体より先に読ませる（持ち主：単位 G。製品のコードは変えない）。
// どの窓も、見えない（不透明度 0）・フォーカスを取らない・タスクバーに出さない形にする。
// 人の前面の窓とキー入力を奪わないため。撮るのは page.screenshot（CDP の画面取得。窓の不透明度に影響されない）。
const { app } = require('electron');
app.on('browser-window-created', (_e, w) => {
  try {
    w.setFocusable(false);
    w.setSkipTaskbar(true);
    w.setOpacity(0);
  } catch { /* 窓が先に壊れたときは何もしない */ }
});
// 手元のキーの暗号化（safeStorage）は人の Windows ログインに結び付く。e2e は別の userData なので影響しない
