// ベンチマーク用：NODE_OPTIONS=--require=<このファイル> で、出した版の本体より先に読ませる（製品のコードは変えない）。
// Albireo 自身の窓（頼みの窓・オーブ・設定など）を、見えない（不透明度 0）・フォーカスを取らない・タスクバーに出さない形にする。
// AI が操作するのはほかのアプリ（メモ帳・ペイントなど）で、Albireo の窓が前に出て邪魔をしないようにするため。
// 頼みと返事は IPC（window.albireo）で渡し、Albireo の窓は押さない。tests/e2e/hook.cjs と同じ。
// NODE_OPTIONS は本体が起こす子のプロセス（AI のシェルの node など）にも渡るので、Electron の本体のときだけ動く。
if (process.versions.electron && process.type === 'browser') {
  const { app } = require('electron');
  app.on('browser-window-created', (_e, w) => {
    try {
      w.setFocusable(false);
      w.setSkipTaskbar(true);
      w.setOpacity(0);
    } catch { /* 窓が先に壊れたときは何もしない */ }
  });
}
