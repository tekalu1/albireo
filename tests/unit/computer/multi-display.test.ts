import { describe, expect, it } from 'vitest';
import { createHarness } from '../../../src/pleiad/tests/lib/computer-harness.mjs';

const issueDisplays = [
  { id: 'main', index: 1, primary: true, scale: 1.5, bounds: { x: 0, y: 0, width: 2560, height: 1600 } },
  { id: 'upper-left', index: 2, primary: false, scale: 1.5, bounds: { x: -671, y: -2160, width: 3840, height: 2160 } },
];

describe('multi-display computer use', () => {
  it('lists negative origins and scales, and switching display invalidates the old screenshot basis', async () => {
    const h = await createHarness({ driverOptions: { displays: issueDisplays } } as any);
    try {
      const c = h.connect();
      const listed = await c.call('list_displays');
      expect(c.text(listed)).toContain('-671');
      expect(c.text(listed)).toContain('3840×2160');
      await c.call('screenshot', { display: 1 });
      await c.call('switch_display', { display: 2 });
      const click = await c.call('left_click', { coordinate: [10, 10] });
      expect(click.isError).toBe(true);
      await c.call('screenshot', { display: 2 });
      const ok = await c.call('left_click', { coordinate: [10, 10] });
      expect(ok.isError).not.toBe(true);
      const sent = h.inputs().find(a => Number.isFinite(a.x) && Number.isFinite(a.y));
      expect(sent.x).toBeLessThan(0);
      expect(sent.y).toBeLessThan(0);
    } finally { await h.close(); }
  });
});
