'use strict';
const { ComputerError } = require('./errors.cjs');

// 入力間の見張りと同じく、縦横のずれの合計で人の操作を判定する。
const HUMAN_MOVE_PX = 4;
const moved = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) > HUMAN_MOVE_PX;

// via がない直線は従来の分割数。曲線は短い区間でも各指定点に一度は送る。
function* dragPoints({ from, via, to }) {
  for (const end of [...(via ?? []), to]) {
    const dx = end.x - from.x, dy = end.y - from.y;
    const distance = Math.hypot(dx, dy);
    const steps = via ? Math.max(1, Math.ceil(distance / 8)) : Math.min(40, Math.max(5, Math.ceil(distance / 40)));
    for (let i = 1; i <= steps; i++) {
      yield { x: Math.round(from.x + dx * i / steps), y: Math.round(from.y + dy * i / steps) };
    }
    from = end;
  }
}

// OS の反映が遅れても、最後に送った点かその直前の2点なら自分の移動とみなす。
function watchDrag(action, cursor, signal) {
  const recent = [action.from];
  return point => {
    if (signal?.aborted) throw new ComputerError('stopped', 'drag interrupted');
    if (!action.via) return;
    if (point) {
      recent.push(point);
      if (recent.length > 3) recent.shift();
    }
    const actual = cursor();
    if (recent.every(p => moved(p, actual))) return { yieldedAt: recent.at(-1) };
  };
}

module.exports = { dragPoints, watchDrag, moved };
