import type { BrowserWindow } from 'electron';

// Electron に設定値を読む API はない。窓全体を常にクリック透過にする処理と判定を一緒に管理する。
// メインの窓だけはポインターの位置で透過が切り替わるため、部品ごとに判定する。
const passThrough = new WeakSet<BrowserWindow>();
export function makeClickThrough(win: BrowserWindow): void {
  win.setIgnoreMouseEvents(true);
  passThrough.add(win);
}

/**
 * 入力を下へ通すかを切り替える窓（画面の一時ホワイトボード）。通す間は Albireo の面と見なさず、受ける間（描く・パレット）は面に数える。
 * forward は通す間もポインターの動きを受ける（パレットに乗ったかを画面が知るため）
 */
export function setClickThrough(win: BrowserWindow, on: boolean, forward = false): void {
  if (on) {
    win.setIgnoreMouseEvents(true, forward ? { forward: true } : undefined);
    passThrough.add(win);
  } else {
    win.setIgnoreMouseEvents(false);
    passThrough.delete(win);
  }
}

export function visibleWindow(win: BrowserWindow): boolean {
  return !win.isDestroyed() && win.isVisible() && !win.isMinimized() && win.getOpacity() > 0;
}

export function receivesClicks(win: BrowserWindow): boolean {
  return !passThrough.has(win) && visibleWindow(win);
}
