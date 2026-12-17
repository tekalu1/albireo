import { expect, test, vi } from 'vitest';
import { createMacDesktop, macError, type MacBackend, type MacHelper } from '../../../src/main/computer/platform/darwin';
import { helperCandidates, PERMISSION_PANES } from '../../../src/main/computer/platform/darwin/mac.cjs';
import { callSync } from '../../../src/main/computer/platform/darwin/mac-helper.cjs';

function fakeBackend(overrides: Partial<MacBackend> & { call?: MacHelper['call'] } = {}) {
  const helper: MacHelper = {
    call: overrides.call ?? vi.fn(async () => ({})),
    prompt: vi.fn(),
    stop: vi.fn(),
  };
  const backend: MacBackend = {
    command: '/Applications/Albireo.app/Contents/Helpers/pleiad-computer-helper',
    helper,
    callSync: vi.fn(() => ({ windows: [] })),
    selfPid: 100,
    selfBundleId: 'dev.albireo.desktop',
    dispose: vi.fn(),
    ...overrides,
  };
  return { backend, helper };
}

test('Mac の窓の一覧は CGWindowID を hwnd に入れ、自分とブラウザーと題の無い窓を外す', () => {
  const { backend } = fakeBackend({
    callSync: vi.fn(() => ({
      windows: [
        { id: 11, pid: 200, title: 'メモ', app: 'TextEdit', bundleId: 'com.apple.TextEdit' },
        { id: 12, pid: 100, title: 'Albireo', app: 'Electron', bundleId: 'dev.albireo.desktop' },
        { id: 13, pid: 300, title: 'Google Chrome', app: 'Google Chrome', bundleId: 'com.google.Chrome' },
        { id: 14, pid: 400, title: 'Safari', app: 'Safari', bundleId: 'com.apple.Safari' },
        { id: 15, pid: 500, title: '', app: 'Finder', bundleId: 'com.apple.finder' },
        { id: 16, pid: 600, title: '電卓', app: 'Calculator', bundleId: 'com.apple.calculator' },
      ],
    })),
  });
  const desktop = createMacDesktop({ load: () => backend });
  expect(desktop.windows()).toEqual([
    { hwnd: 11, pid: 200, title: 'メモ', app: 'TextEdit' },
    { hwnd: 16, pid: 600, title: '電卓', app: 'Calculator' },
  ]);
  expect(backend.callSync).toHaveBeenCalledWith('windows', { excludePid: 100, excludeBundleId: 'dev.albireo.desktop' });
});

test('要素の一覧と操作を Desktop の型に合わせる。入力は mode を渡し、結果の matched/appended/menu をそのまま返す', async () => {
  const call = vi.fn(async (op: string, args: Record<string, unknown>) => {
    if (op === 'axElements') {
      return {
        list: [
          { n: 1, role: 'Button', name: '保存', rect: { x: 10, y: 20, w: 80, h: 30 }, actionable: true, fillable: false },
          { n: 2, role: 'TextArea', name: '', rect: { x: 10, y: 60, w: 300, h: 200 }, actionable: false, fillable: true, empty: true },
          { n: 3, role: 'PopUpButton', name: '書式', rect: { x: 10, y: 270, w: 100, h: 24 }, actionable: true, fillable: false, expanded: false },
        ],
      };
    }
    if (op === 'axAct') {
      if (args.op === 'fill') return { matched: true, appended: true };
      return { menu: ['太字', '斜体'] };
    }
    return {};
  });
  const { backend } = fakeBackend({ call });
  const desktop = createMacDesktop({ load: () => backend });
  const win = { hwnd: 11, pid: 200, title: 'メモ' };
  const items = await desktop.elements(win, new AbortController().signal);
  expect(items).toEqual([
    { n: 1, role: 'Button', name: '保存', rect: { x: 10, y: 20, w: 80, h: 30 }, actionable: true, fillable: false },
    { n: 2, role: 'TextArea', name: '', rect: { x: 10, y: 60, w: 300, h: 200 }, actionable: false, fillable: true, empty: true },
    { n: 3, role: 'PopUpButton', name: '書式', rect: { x: 10, y: 270, w: 100, h: 24 }, actionable: true, fillable: false, expanded: false },
  ]);
  expect(await desktop.act(win, items[0], new AbortController().signal)).toEqual({ menu: ['太字', '斜体'] });
  expect(call).toHaveBeenLastCalledWith('axAct', { id: 11, pid: 200, n: 1, op: 'click' }, { signal: expect.any(AbortSignal) });
  expect(await desktop.act(win, items[1], new AbortController().signal, '本文', 'newLine')).toEqual({ matched: true, appended: true });
  expect(call).toHaveBeenLastCalledWith('axAct', { id: 11, pid: 200, n: 2, op: 'fill', text: '本文', mode: 'newLine' }, { signal: expect.any(AbortSignal) });
  desktop.close();
  expect(backend.dispose).toHaveBeenCalledOnce();
});

test('許可が無いときは computer.permission にする', async () => {
  const { backend } = fakeBackend({
    call: vi.fn(async () => { throw Object.assign(new Error('no permission'), { code: 'permission', permission: 'screen' }); }),
  });
  const desktop = createMacDesktop({ load: () => backend });
  await expect(desktop.elements({ hwnd: 1, pid: 2, title: 'x' }, new AbortController().signal)).rejects.toThrow('computer.permission');
  expect(macError({ code: 'not_found' }).message).toBe('computer.windowChanged');
  expect(macError({ code: 'outside' }).message).toBe('computer.bounds');
  expect(macError({ code: 'failed' }).message).toBe('computer.uia');
  expect(PERMISSION_PANES.accessibility).toContain('Privacy_Accessibility');
});

test('同期の一覧で許可が無いときも computer.permission にし、確認とペインを頼む。窓が消えていたら computer.windowChanged', async () => {
  const { backend, helper } = fakeBackend({
    callSync: vi.fn(() => { throw Object.assign(new Error('no permission'), { code: 'permission', permission: 'accessibility' }); }),
  });
  const desktop = createMacDesktop({ load: () => backend });
  expect(() => desktop.windows()).toThrow('computer.permission');
  expect(helper.prompt).toHaveBeenCalledWith('accessibility');

  const gone = fakeBackend({
    call: vi.fn(async () => { throw Object.assign(new Error('window 9 is not on screen'), { code: 'not_found' }); }),
  });
  const desktop2 = createMacDesktop({ load: () => gone.backend });
  await expect(desktop2.elements({ hwnd: 9, pid: 2, title: 'x' }, new AbortController().signal)).rejects.toThrow('computer.windowChanged');
});

test('ヘルパーの置き場所は、パッケージでは Contents/Helpers、開発中は desktop/computer/mac/dist', () => {
  const packaged = helperCandidates({ resourcesPath: '/Applications/Albireo.app/Contents/Resources', isPackaged: true });
  expect(packaged[0].replace(/\\/g, '/')).toMatch(/Contents\/Helpers\/pleiad-computer-helper$/);
  const dev = helperCandidates({ isPackaged: false, dir: 'C:/work/albireo-wt/mac-desktop/src/main/computer/platform/darwin' });
  expect(dev[0].replace(/\\/g, '/')).toMatch(/mac-desktop\/desktop\/computer\/mac\/dist\/pleiad-computer-helper$/);
});

test('同期の呼び出しは、ヘルパーの hello と答えを読む', () => {
  const script = [
    'process.stdout.write(JSON.stringify({ event: "hello", protocol: 1, os: "test", arch: "arm64" }) + "\\n");',
    'let buf = ""; process.stdin.on("data", c => buf += c);',
    'process.stdin.on("end", () => { const req = JSON.parse(buf.trim()); process.stdout.write(JSON.stringify({ id: req.id, ok: true, data: { windows: [{ id: req.args.x }] } }) + "\\n"); });',
  ].join(' ');
  const data = callSync({ command: process.execPath, args: ['-e', script], op: 'windows', data: { x: 7 } });
  expect(data).toEqual({ windows: [{ id: 7 }] });
});
