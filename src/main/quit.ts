/**
 * 終了のやり直し（app.quit）を次のタスクへ遅らせる。
 * macOS の Quit AppleEvent（Dock の「終了」など）の処理中に、同じマイクロタスクで app.quit() を呼ぶと、
 * 窓だけ閉じてプロセスが終わらないことがある（activate で本体の窓だけが戻り、声の窓が失われる）。
 */
export function deferQuit(quit: () => void): void {
  setTimeout(quit, 0);
}

type QuitEvent = { preventDefault(): void };
type QuitApp = {
  on(event: 'before-quit' | 'will-quit', listener: (event: QuitEvent) => void): unknown;
  quit(): void;
};

/**
 * 終了を一度止めて、片付け（cleanup）が終わるか waitMs が過ぎるのを待ってから app.quit() をやり直す。
 * 待っている間にもう一度終了を求められても、止めたままにする（二度目の要求で片付けの待ちをすり抜けさせない）。
 * 片付けが終わらないときも waitMs で打ち切り、終了が永久に止まらないようにする。
 */
export function installQuitWait(
  app: QuitApp,
  eventName: 'before-quit' | 'will-quit',
  cleanup: () => Promise<unknown> | undefined | void,
  waitMs: number,
): void {
  let started = false;
  let ready = false;
  app.on(eventName, (event) => {
    if (ready) return;
    event.preventDefault();
    if (started) return;
    started = true;
    let stopped: Promise<unknown>;
    try { stopped = Promise.resolve(cleanup()); } catch { stopped = Promise.resolve(); }
    const limit = new Promise<void>((resolve) => { setTimeout(resolve, waitMs); });
    void Promise.race([stopped, limit]).then(() => {
      ready = true;
      deferQuit(() => app.quit());
    });
  });
}
