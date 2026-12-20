// e2e 用（hook.cjs に重ねて読む。tests/e2e/flow-ux-improve.mjs が使う）。製品のコードは変えない。
// 画面のホワイトボード（src/main/computer/overlay.ts）は、人が描く間だけ窓がマウスと焦点を受け、Esc を全体のキーとして握る。
// e2e の窓は見えない（不透明度 0）ので、そのままだと、ほかの作業が使っている実画面のクリックと Esc を、見えない窓が奪ってしまう。
// そこで、どの窓も OS のマウスを素通しし、焦点を取らず、Esc を全体のキーとして握らないようにする。
// 押す・引く・Esc は CDP（Playwright）で窓の中へ直に送るので、この設定に影響されない（overlay は窓の中の keydown でも Esc を受ける）。
if (!process.versions.electron) {
  module.exports = {};
} else {
const { BrowserWindow, globalShortcut } = require('electron');

const P = BrowserWindow.prototype;
const ignore = P.setIgnoreMouseEvents;
P.setIgnoreMouseEvents = function setIgnoreMouseEvents() { return ignore.call(this, true); };
const focusable = P.setFocusable;
P.setFocusable = function setFocusable() { return focusable.call(this, false); };
P.focus = function focus() { /* 焦点を取らない */ };

const register = globalShortcut.register.bind(globalShortcut);
globalShortcut.register = (accelerator, fn) => (/^escape$/i.test(String(accelerator)) ? false : register(accelerator, fn));

// 画面収録の許可が無い Mac では、desktopCapturer が OS の許可のダイアログを人の画面に出してしまう。
// e2e ではダイアログを出さず、写しが取れない（空の一覧）として扱う（overlay は無地の地に線を焼き込む。その道を確かめる）
const { desktopCapturer, systemPreferences } = require('electron');
if (process.platform === 'darwin' && systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
  try { desktopCapturer.getSources = async () => []; } catch { /* 差し替えられないときはそのまま */ }
}

// 返事の読み上げ（TTS）は動かしたまま、この PC のスピーカーからは音を出さない
const { app } = require('electron');
app.on('web-contents-created', (_e, wc) => { try { wc.setAudioMuted(true); } catch { /* 先に壊れたときは何もしない */ } });
}
