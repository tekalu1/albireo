// open_application の起動の待ち（src/pleiad/desktop/computer/apps.cjs の launch。Albireo の変更）。
// スタートメニューの AUMID で起こしたアプリの窓が exe のアプリとして見えても、窓が出たら待ち切らずに返す。
import { expect, test } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createApps } = require('../../../src/pleiad/desktop/computer/apps.cjs');

const EXCEL = 'C:\\Program Files\\Office\\EXCEL.EXE';
const OTHER = 'C:\\Windows\\System32\\notepad.exe';

/** hwnd 1 は前からある別のアプリ。shellOpen の後、shown 回目の確かめで hwnd 2（exe のアプリ）が出る */
function fakeWin32(shown: number, exe = EXCEL, description = 'Microsoft Excel') {
  let polls = 0;
  let opened = false;
  const windows = () => (opened && polls >= shown ? [1, 2] : [1]);
  return {
    win32: {
      topLevelWindows: () => { if (opened) polls++; return windows(); },
      windowInfo: (hwnd: number) => ({ pid: hwnd * 100, title: `w${hwnd}`, visible: true, cloaked: false, exStyle: 0 }),
      processPath: (pid: number) => (pid === 200 ? exe : OTHER),
      processAumid: () => null,
      childWindows: () => [],
      fileDescription: async (p: string) => (p === exe ? description : 'Notepad'),
      processElevated: () => false,
      shellOpen: async () => { opened = true; return { ok: true }; },
      activate: () => true,
    },
    polls: () => polls,
  };
}

const app = { id: 'aumid:Microsoft.Office.EXCEL.EXE.15', kind: 'aumid', name: 'Excel', aumid: 'Microsoft.Office.EXCEL.EXE.15' };

test('AUMID で起こし、窓が exe のアプリとして出たら、その時点で返す', async () => {
  const fake = fakeWin32(2);
  const apps = createApps({ win32: fake.win32, sleep: async () => {}, listStartApps: async () => [] });
  const r = await apps.launch(app);
  expect(r).toMatchObject({ started: true, alreadyRunning: false, app: { kind: 'exe', name: 'Microsoft Excel', path: EXCEL } });
  expect(fake.polls()).toBe(2);
});

test('名前の当たらない新しい窓は、起動したアプリと見なさない（待ち切って、頼まれたアプリを返す）', async () => {
  const fake = fakeWin32(1, 'C:\\Tools\\other.exe', 'Other Tool');
  const apps = createApps({ win32: fake.win32, sleep: async () => {}, listStartApps: async () => [] });
  const r = await apps.launch(app);
  expect(r).toEqual({ started: true, alreadyRunning: false, app });
});

test('display 指定では、動いている窓をそのディスプレイの中央へ 0 幅・0 高さにせず動かす', async () => {
  const moves: number[][] = [];
  const path = 'C:\\Tools\\move-me.exe';
  const win32 = {
    topLevelWindows: () => [1],
    windowInfo: () => ({ pid: 200, title: 'Move me', visible: true, cloaked: false, iconic: false, exStyle: 0,
      rect: { left: 100, top: 100, right: 1100, bottom: 700 } }),
    processPath: () => path,
    processAumid: () => null,
    childWindows: () => [],
    fileDescription: async () => 'Move me',
    processElevated: () => false,
    shellOpen: async () => ({ ok: true }),
    setWindowPos: (_hwnd: number, x: number, y: number, width: number, height: number, flags: number) => { moves.push([x, y, width, height, flags]); return true; },
    activate: () => true,
  };
  const apps = createApps({ win32, sleep: async () => {}, listStartApps: async () => [], exists: () => true });
  const target = { x: -671, y: -2160, width: 3840, height: 2160 };
  const r = await apps.launch({ id: 'exe:c:/tools/move-me.exe', kind: 'exe', name: 'Move me', path }, { display: target });
  expect(r.alreadyRunning).toBe(true);
  expect(moves).toEqual([[749, -1380, 1000, 600, 0x4 | 0x10]]);
  expect(moves[0][2]).toBeGreaterThan(0);
  expect(moves[0][3]).toBeGreaterThan(0);
});

test('実行ファイル名・表示名の完全一致をペイント 3D の部分一致より優先する', async () => {
  const apps = createApps({ win32: fakeWin32(1).win32, listStartApps: async () => [
    { name: 'ペイント 3D', appId: 'Microsoft.MSPaint_example!Microsoft.MSPaint', executable: 'PaintStudio.View.exe' },
    { name: 'ペイント', appId: 'Microsoft.Paint_example!App', executable: 'mspaint.exe' },
  ] });
  for (const query of ['MSPaint.exe', 'ペイント']) {
    const hits = await apps.findApp(query);
    expect(hits[0]?.aumid).toBe('Microsoft.Paint_example!App');
    expect(hits[1]?.name).toBe('ペイント 3D');
  }
});

test('キーを送る直前に前面のプロセスが変わったら入力しない', async () => {
  const { createComputerService } = require('../../../src/pleiad/desktop/computer/service.cjs');
  let sent = false;
  const result = await new Promise(resolve => {
    const service = createComputerService({
      post: resolve,
      backend: {
        listDisplays: () => [],
        desktop: { check: () => ({ locked: false }) },
        apps: { inspectForeground: () => ({ pid: 2 }) },
        input: { validate() {}, perform() { sent = true; }, releaseAll: () => [] },
      },
    });
    service.handleMessage({ type: 'computer-call', id: 1, op: 'input',
      args: { actions: [{ type: 'key', combo: 'a' }], expect: { pid: 1 } } });
  });
  expect(result).toMatchObject({ ok: false, error: { code: 'target_changed', done: 0 } });
  expect(sent).toBe(false);
});
