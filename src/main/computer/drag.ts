import { setTimeout as sleep } from 'node:timers/promises';
import type { Mouse } from './borrow';
import type { Point } from './grounding';

const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

/** 左ボタンを押したまま start から end まで動かして離す。人の入力や窓の変化があれば途中で離して止める。 */
export async function drag(mouse: Mouse, start: Point, end: Point, signal: AbortSignal) {
  if (!mouse.down || !mouse.up) throw new Error('computer.input');
  signal.throwIfAborted();
  const original = mouse.cursor();
  let expected = original;
  let tick = mouse.inputTick();
  let down = false;
  const check = () => {
    signal.throwIfAborted();
    if (mouse.inputTick() !== tick || !same(mouse.cursor(), expected) || !(mouse.dragCheck ?? mouse.check).call(mouse)) {
      throw new Error('computer.interrupted');
    }
  };
  try {
    check();
    tick = mouse.move(start);
    expected = start;
    await sleep(30, undefined, { signal });
    check();
    tick = mouse.down();
    down = true;
    await sleep(30, undefined, { signal });
    const distance = Math.hypot(end.x - start.x, end.y - start.y);
    const steps = Math.max(12, Math.min(60, Math.ceil(distance / 10)));
    for (let i = 1; i <= steps; i++) {
      const p = {
        x: Math.round(start.x + (end.x - start.x) * i / steps),
        y: Math.round(start.y + (end.y - start.y) * i / steps),
      };
      check();
      const send = mouse.drag ?? mouse.move;
      tick = send.call(mouse, p);
      expected = p;
      await sleep(12, undefined, { signal });
    }
    check();
    tick = mouse.up();
    down = false;
    await sleep(40, undefined, { signal });
  } catch (error) {
    if (down) {
      try { mouse.up(); } catch { /* 離せなくても元の失敗を返す */ }
    }
    throw error;
  }
}
