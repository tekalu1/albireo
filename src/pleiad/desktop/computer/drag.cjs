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

function checkDrag(action, expected, cursor, signal) {
  if (signal?.aborted || (action.via && moved(expected, cursor()))) throw new ComputerError('stopped', 'drag interrupted');
}

module.exports = { dragPoints, checkDrag, moved };
