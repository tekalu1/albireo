import { expect, it } from 'vitest';
import { captionScrollDelta } from '../../../src/renderer/main/caption-follow';

it('2 行の窓でも同じ行の語を読み進める間はスクロール位置が揺れない', () => {
  const box = { top: 0, bottom: 38, height: 38 };
  let scrollTop = 0;
  const positions = [38, 38, 38].map(wordTop => {
    const top = wordTop - scrollTop;
    scrollTop += captionScrollDelta(box, { top, bottom: top + 19, height: 19 }, 28);
    return scrollTop;
  });
  expect(positions).toEqual([28.5, 28.5, 28.5]);
});
