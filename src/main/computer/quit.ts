/**
 * 終了のやり直し（app.quit）を次のタスクへ遅らせる。
 * macOS の Quit AppleEvent（Dock の「終了」など）の処理中に、同じマイクロタスクで app.quit() を呼ぶと、
 * 窓だけ閉じてプロセスが終わらないことがある（activate で本体の窓だけが戻り、声の窓が失われる）。
 */
export function deferQuit(quit: () => void): void {
  setTimeout(quit, 0);
}
