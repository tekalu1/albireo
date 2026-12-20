import { expect, test, vi } from 'vitest';
import {
  createMacDesktop, macBackend, macError, macHelperPermissions, requestMacHelperPermission, resetMacBackend, resetMacPermissionState,
  type MacBackend, type MacHelper,
} from '../../../src/main/computer/platform/darwin';
import { helperCandidates, PERMISSION_PANES } from '../../../src/main/computer/platform/darwin/mac.cjs';
import { callOnce, callSync } from '../../../src/main/computer/platform/darwin/mac-helper.cjs';
import { trackPreviewWindowTrust } from '../../../src/main/content/preview-window-registry';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

function markPreview(id: number) {
  const win = { getMediaSourceId: () => `window:${id}:0`, once: vi.fn(), isDestroyed: () => false, isFocused: () => false };
  trackPreviewWindowTrust({ register: (_window: Electron.BrowserWindow, _data: { kind?: string }) => ({}) }).register(win as never, { kind: 'preview' });
}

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

test('Mac の窓の一覧は CGWindowID を hwnd に入れ、ブラウザーと題の無い窓を外し、自分はプレビューだけ残す', () => {
  markPreview(12);
  const { backend } = fakeBackend({
    callSync: vi.fn(() => ({
      windows: [
        { id: 11, pid: 200, title: 'メモ', app: 'TextEdit', bundleId: 'com.apple.TextEdit' },
        { id: 12, pid: 100, title: 'Albireo preview', app: 'Electron', bundleId: 'dev.albireo.desktop' },
        { id: 17, pid: 100, title: 'Albireo settings', app: 'Electron', bundleId: 'dev.albireo.desktop' },
        { id: 18, pid: 101, title: 'Helper', bundleId: 'dev.albireo.desktop.helper' },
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
    { hwnd: 12, pid: 100, title: 'Albireo preview', app: 'Electron' },
    { hwnd: 16, pid: 600, title: '電卓', app: 'Calculator' },
  ]);
  expect(backend.callSync).toHaveBeenCalledWith('windows', { excludePid: 0 });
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
  expect(macError({ code: 'failed', message: 'stale' }).message).toBe('computer.windowChanged');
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

const ANSWER_SCRIPT = [
  'process.stdout.write(JSON.stringify({ event: "hello", protocol: 1, os: "test", arch: "arm64" }) + "\\n");',
  'let buf = ""; process.stdin.on("data", c => buf += c);',
  'process.stdin.on("end", () => { const req = JSON.parse(buf.trim()); process.stdout.write(JSON.stringify({ id: req.id, ok: true, data: { op: req.op, args: req.args, screen: false, accessibility: true } }) + "\\n"); });',
].join(' ');

test('1 回だけの非同期の呼び出しは、新しいプロセスで hello と答えを読む', async () => {
  const data = await callOnce({ command: process.execPath, args: ['-e', ANSWER_SCRIPT], op: 'permissions' });
  expect(data).toMatchObject({ op: 'permissions', screen: false, accessibility: true });
});

test('1 回だけの呼び出しは、答えないヘルパーを timeout で止め、起きないヘルパーは failed にする', async () => {
  await expect(callOnce({ command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], op: 'permissions', timeout: 200 }))
    .rejects.toMatchObject({ code: 'timeout' });
  await expect(callOnce({ command: '/nonexistent/pleiad-computer-helper', op: 'permissions' }))
    .rejects.toMatchObject({ code: 'failed' });
  await expect(callOnce({ command: process.execPath, args: ['-e', 'process.exit(3)'], op: 'permissions' }))
    .rejects.toMatchObject({ code: 'failed' });
});

test('許可の状態はヘルパーに聞き、同時の問い合わせは 1 回にまとめる', async () => {
  resetMacPermissionState();
  const once = vi.fn(async () => ({ screen: true, accessibility: false }));
  const deps = { command: () => '/x/pleiad-computer-helper', callOnce: once };
  const [a, b] = await Promise.all([macHelperPermissions(deps), macHelperPermissions(deps)]);
  expect(a).toEqual({ screen: true, accessibility: false });
  expect(b).toBe(a);
  expect(once).toHaveBeenCalledTimes(1);
  expect(once).toHaveBeenCalledWith(expect.objectContaining({ command: '/x/pleiad-computer-helper', op: 'permissions', timeout: expect.any(Number) }));
  // 終われば次はまた新しく聞く（許可の直後の古い結果を使わない）
  await macHelperPermissions(deps);
  expect(once).toHaveBeenCalledTimes(2);
});

test('ヘルパーが無い・答えないときは null（呼ぶ側は本体の結果に戻す）', async () => {
  resetMacPermissionState();
  const once = vi.fn(async () => { throw Object.assign(new Error('timed out'), { code: 'timeout' }); });
  await expect(macHelperPermissions({ command: () => undefined, callOnce: once })).resolves.toBeNull();
  expect(once).not.toHaveBeenCalled();
  await expect(macHelperPermissions({ command: () => '/x/helper', callOnce: once })).resolves.toBeNull();
  // 答えの形が崩れていても「許可済み」にはしない
  await expect(macHelperPermissions({ command: () => '/x/helper', callOnce: async () => ({ screen: 'yes' }) }))
    .resolves.toEqual({ screen: false, accessibility: false });
});

test('許可が無い → ある に変わったら、起きている撮影・入力のヘルパーを起こし直させる', async () => {
  resetMacPermissionState();
  resetMacBackend();
  const { backend } = fakeBackend();
  macBackend(() => backend);
  let answer = { screen: false, accessibility: false };
  const deps = { command: () => '/x/helper', callOnce: async () => answer };
  await macHelperPermissions(deps);
  await macHelperPermissions(deps);
  expect(backend.helper.stop).not.toHaveBeenCalled();
  answer = { screen: true, accessibility: false };
  await macHelperPermissions(deps);
  expect(backend.helper.stop).toHaveBeenCalledTimes(1);
  // 変わらなければ止めない
  await macHelperPermissions(deps);
  expect(backend.helper.stop).toHaveBeenCalledTimes(1);
  resetMacBackend();
  resetMacPermissionState();
});

test('許可を求めるのは 1 回だけのヘルパーで、答えなければ false', async () => {
  const once = vi.fn(async () => ({ granted: false }));
  await expect(requestMacHelperPermission('screen', { command: () => '/x/helper', callOnce: once })).resolves.toBe(true);
  expect(once).toHaveBeenCalledWith(expect.objectContaining({ op: 'request', data: { permission: 'screen' } }));
  await expect(requestMacHelperPermission('accessibility', { command: () => undefined, callOnce: once })).resolves.toBe(false);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await expect(requestMacHelperPermission('screen', { command: () => '/x/helper', callOnce: async () => { throw new Error('boom'); } })).resolves.toBe(false);
  warn.mockRestore();
});

test('Mac の窓の前面化と照合は CGWindowID の窓単位でヘルパーに頼む。false は false のまま返す', async () => {
  const call = vi.fn(async (op: string) => op === 'axActivateWindow' ? { activated: true } : op === 'axIsFocusedWindow' ? { focused: false } : {});
  const { backend } = fakeBackend({ call });
  const desktop = createMacDesktop({ load: () => backend });
  const win = { hwnd: 11, pid: 200, title: 'メモ' };
  const signal = new AbortController().signal;
  await expect(desktop.activateWindow?.(win, signal)).resolves.toBe(true);
  expect(call).toHaveBeenLastCalledWith('axActivateWindow', { id: 11, pid: 200 }, { signal });
  await expect(desktop.isForegroundWindow?.(win)).resolves.toBe(false);
  expect(call).toHaveBeenLastCalledWith('axIsFocusedWindow', { id: 11, pid: 200 });
});

test('Mac では対象の窓かそのダイアログのうち、ヘルパーが返す実際の受け手を渡す', async () => {
  const call = vi.fn(async (op: string) => op === 'axIsFocusedWindow'
    ? { focused: true, window: { id: 12, title: '名前を付けて保存' } }
    : {});
  const { backend } = fakeBackend({ call });
  const desktop = createMacDesktop({ load: () => backend });
  const win = { hwnd: 11, pid: 200, title: 'メモ' };
  await expect(desktop.keyboardReceiver?.(win)).resolves.toEqual({ hwnd: 12, pid: 200, title: '名前を付けて保存' });
  expect(call).toHaveBeenLastCalledWith('axIsFocusedWindow', { id: 11, pid: 200 });
});

test('Mac のヘルパーのエラーは Pleiad の service と同じ ComputerError（instanceof が通り、code と permission を失わない）', () => {
  const { parseLine } = require('../../../src/main/computer/platform/darwin/mac-helper.cjs');
  const { ComputerError } = require('../../../src/pleiad/desktop/computer/errors.cjs');
  const parsed = parseLine(JSON.stringify({ id: 1, ok: false, error: { code: 'permission', message: 'no screen recording', permission: 'screen' } }));
  expect(parsed.error).toBeInstanceOf(ComputerError);
  expect(parsed.error).toMatchObject({ code: 'permission', permission: 'screen' });
});
