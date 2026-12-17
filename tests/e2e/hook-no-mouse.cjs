// e2e 用（hook.cjs に重ねて読む）：どの窓も OS のマウスを素通しする。ほかの作業が実画面でマウスを使っている間でも、
// 見えない窓がクリックを受け取らないようにする（押す・引くは CDP で窓の中へ直に送るので、この設定に影響されない）。
const { app } = require('electron');
app.on('browser-window-created', (_e, w) => {
  try { w.setIgnoreMouseEvents(true); } catch { /* 窓が先に壊れたときは何もしない */ }
});
