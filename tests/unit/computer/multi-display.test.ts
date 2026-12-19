import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { createHarness } from '../../../src/pleiad/tests/lib/computer-harness.mjs';

const require = createRequire(import.meta.url);
const { planCapture } = require('../../../src/main/computer/platform/darwin/mac.cjs');
const { createMacApps } = require('../../../src/main/computer/platform/darwin/mac-apps.cjs');

const main = { id: 'main', index: 1, primary: true, scale: 1.5, bounds: { x: 0, y: 0, width: 2560, height: 1600 } };
const arrangements = [
  ['upper-left', main, { id: 'upper-left', index: 2, primary: false, scale: 2, bounds: { x: -671, y: -2160, width: 3840, height: 2160 } }],
  ['right', main, { id: 'right', index: 2, primary: false, scale: 2, bounds: { x: 2560, y: 0, width: 3840, height: 2160 } }],
  ['below', { ...main, bounds: { x: 0, y: 0, width: 2560, height: 800 } }, { id: 'below', index: 2, primary: false, scale: 1, bounds: { x: 0, y: 800, width: 1920, height: 1080 } }],
] as const;

describe('multi-display computer use', () => {
  it('lists negative origins and scales, and switching display invalidates the old screenshot basis', async () => {
    const secondary = arrangements[0][2];
    const h = await createHarness({ driverOptions: { displays: [main, secondary] } } as any);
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

  it.each(arrangements)('sends image coordinates to the selected %s display', async (_name, primary, secondary) => {
    const h = await createHarness({ driverOptions: { displays: [primary, secondary] } } as any);
    try {
      const c = h.connect();
      await c.call('screenshot', { display: 2 });
      const ok = await c.call('left_click', { coordinate: [10, 10] });
      expect(ok.isError).not.toBe(true);
      const sent = h.inputs().find(a => Number.isFinite(a.x) && Number.isFinite(a.y));
      expect(sent.x).toBeGreaterThanOrEqual(secondary.bounds.x);
      expect(sent.y).toBeGreaterThanOrEqual(secondary.bounds.y);
      expect(sent.x).toBeLessThan(secondary.bounds.x + 100);
      expect(sent.y).toBeLessThan(secondary.bounds.y + 100);
    } finally { await h.close(); }
  });

  it('macOS capture planning keeps negative origins and Retina scale in output pixels per point', () => {
    const display = { bounds: { x: -1440, y: -900, width: 2560, height: 1440 }, scale: 2 };
    const plan = planCapture({ region: { x: -1400, y: -800, width: 100, height: 100 } }, display);
    expect(plan.wanted).toEqual({ x: -1400, y: -800, width: 100, height: 100 });
    expect(plan.width).toBe(200);
    expect(plan.height).toBe(200);
    expect(plan.scale).toBe(2);
  });

  it('macOS open_application asks the helper to move the app window to the requested display', async () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const helper = { call: async (op: string, args: Record<string, unknown>) => {
      calls.push([op, args]);
      if (op === 'apps') return { running: [{ pid: 200, bundleId: 'com.example.App', bundlePath: '/Applications/App.app', name: 'App' }], installed: [] };
      if (op === 'moveWindowToDisplay') return { moved: true };
      if (op === 'activate') return { activated: true };
      return {};
    } };
    const apps = createMacApps({ helper, selfPid: 1, selfExe: '/Applications/Albireo.app/Contents/MacOS/Albireo' });
    const display = { x: -1440, y: -900, width: 2560, height: 1440 };
    const result = await apps.launch({ id: 'bundle:com.example.App', kind: 'bundle', name: 'App', path: '/Applications/App.app', bundleId: 'com.example.App' }, { display });
    expect(result.alreadyRunning).toBe(true);
    expect(calls).toContainEqual(['moveWindowToDisplay', { pid: 200, x: -1440, y: -900, width: 2560, height: 1440 }]);
    expect(calls.map(c => c[0])).toEqual(['apps', 'moveWindowToDisplay', 'activate']);
  });
});

it('Mac の表示名・アプリ名・実行ファイル名の完全一致を実行中の部分一致より優先する', async () => {
  const apps = createMacApps({ helper: { call: async () => ({
    running: [{ name: 'Brush Pro', bundleId: 'org.brushplus', pid: 5 }],
    installed: [{ name: 'Brush', bundleId: 'org.editor', bundlePath: '/Applications/Editor.app', executable: '/Applications/Editor.app/Contents/MacOS/BrushTool' }],
  }) } });
  for (const query of ['Brush', 'Editor.app', 'BrushTool']) {
    expect((await apps.findApp(query))[0]?.bundleId).toBe('org.editor');
  }
});
