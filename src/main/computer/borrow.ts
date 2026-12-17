import { setTimeout as sleep } from 'node:timers/promises';
import type { ComputerEvents } from '@shared/computer';
import type { Point } from './grounding';

export interface Mouse {
  inputTick(): number;
  cursor(): Point;
  move(point: Point): number;
  click(): number;
  down?(): number;
  up?(): number;
  drag?(point: Point): number;
  check(): boolean;
  dragCheck?(): boolean;
}

export interface BorrowUI {
  event(value: ComputerEvents['computer:borrow']): void;
  escape(stop: () => void): () => void;
  stop(): void;
}

const same = (a: Point,b: Point) => a.x === b.x && a.y === b.y;

/** 送った入力の時刻・位置だけは認め、それ以外は人に譲る。実入力後には元の位置へ動かさない。 */
export async function borrow(mouse: Mouse, target: Point, signal: AbortSignal, ui: BorrowUI) {
  signal.throwIfAborted();
  const original = mouse.cursor();
  let expected = original;
  let tick = mouse.inputTick();
  let release: (() => void) | undefined;
  let finished = false;
  const unchanged = () => mouse.inputTick() === tick && same(mouse.cursor(),expected);
  const finish = () => {
    if (finished) return;
    finished = true;
    clearInterval(timer);
    signal.removeEventListener('abort', finish);
    try {
      release?.();
      if (release && expected === target && unchanged()) mouse.move(original);
    } catch {
      // 返す先のモニターが外れたときなど、失敗しても入力を繰り返さない。
    } finally {
      ui.event({ phase:release ? 'returned' : 'cancelled' });
    }
  };
  const check = () => {
    signal.throwIfAborted();
    if (!unchanged() || !mouse.check()) throw new Error('computer.interrupted');
  };
  const timer = setInterval(() => {
    try { check(); } catch { ui.stop(); }
  }, 15);
  signal.addEventListener('abort', finish, { once:true });
  try {
    check();
    ui.event({phase:'countdown',seconds:3});
    await sleep(3000,undefined,{signal});
    check();
    // Esc 単独を奪うのは、実際にマウスを使っている間だけ。
    release = ui.escape(ui.stop);
    ui.event({phase:'borrowing'});
    check();
    tick = mouse.move(target);
    expected = target;
    await sleep(80,undefined,{signal});
    check();
    tick = mouse.click();
  } catch (error) {
    if (!signal.aborted) ui.stop();
    throw error;
  } finally { finish(); }
}
