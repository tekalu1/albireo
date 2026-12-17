import { afterEach, expect, test, vi } from 'vitest';
import { buttons, launch, matches } from '../../../src/main/computer/platform/win32/launch';
import { Apps } from '../../../src/main/computer/operations';

const api = vi.hoisted(() => ({
  launch:vi.fn(), shellOpen:vi.fn(), topLevelWindows:vi.fn(), windowInfo:vi.fn(), processPath:vi.fn(),
  elements:vi.fn(), act:vi.fn(), windows:vi.fn(), close:vi.fn(), foreground:vi.fn(), sendInput:vi.fn(),
}));
vi.mock('../../../src/main/computer/platform/win32/index', () => ({win32:()=>api, windowsDesktop:api}));
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

const noScan = { shortcuts: [], startApps: async () => [] };

test('起動前の窓と違うアプリを除き、フォルダーの出現を待つ。鍵や任意のコマンドは渡さない', async () => {
  vi.stubEnv('SystemRoot','C:/Windows');
  vi.stubEnv('FIREWORKS_API_KEY','test-only');
  api.topLevelWindows.mockReturnValueOnce([1,2]).mockReturnValueOnce([1,2,3]).mockReturnValue([1,2,3,4]);
  api.windowInfo.mockImplementation(hwnd => ({
    pid:hwnd, title:'ダウンロード - エクスプローラー', className:'CabinetWClass', visible:true, rect:{},
  }));
  api.processPath.mockImplementation(pid => pid === 3 ? 'other.exe' : 'explorer.exe');
  const win = await launch('downloads',AbortSignal.timeout(2000));
  expect(win.hwnd).toBe(4);
  expect(api.launch).toHaveBeenCalledOnce();
  const [, args, env] = api.launch.mock.calls[0];
  expect(args).toBe('/separate,/n,shell:Downloads');
  expect(env).not.toHaveProperty('FIREWORKS_API_KEY');
  const apps = new Apps(api);
  const id = apps.remember(win);
  expect(apps.target(id)).toBe(win);
  expect(matches('downloads','explorer.exe','CabinetWClass','ホーム')).toBe(false);
  expect(matches('explorer','explorer.exe','Shell_TrayWnd','PC')).toBe(false);
  expect(matches('notepad','notepad.exe','Notepad','タイトルなし - メモ帳')).toBe(true);
});

test('設定の窓だけでは成功にせず、ディスプレイの要素が出るまで待つ。停止後は起動しない', async () => {
  vi.stubEnv('SystemRoot','C:/Windows');
  api.topLevelWindows.mockReturnValue([4]);
  api.windowInfo.mockReturnValue({pid:12,title:'設定',className:'ApplicationFrameWindow',visible:true,rect:{}});
  api.processPath.mockReturnValue('ApplicationFrameHost.exe');
  api.elements.mockResolvedValueOnce([]).mockResolvedValueOnce([{automationId:'SystemSettings_Display_MainMonitor_CheckBox'}]);
  expect((await launch('display',AbortSignal.timeout(2000))).hwnd).toBe(4);
  expect(api.elements).toHaveBeenCalledTimes(2);
  await expect(launch('display',AbortSignal.abort())).rejects.toThrow();
  expect(api.launch).toHaveBeenCalledOnce();
});

test('電卓では許可した整数と演算子だけを UIA のボタン番号に変換する', () => {
  expect(buttons('１２ × 34')).toEqual(['num1Button','num2Button','multiplyButton','num3Button','num4Button','equalButton']);
  expect(buttons('12/34')[2]).toBe('divideButton');
  for (const invalid of ['','score','12+3+4','12*3;close','12/Infinity']) {
    expect(() => buttons(invalid)).toThrow('computer.expression');
  }
});

test('日本語名「ペイント」で mspaint.exe を開き、新しい窓を確認して返す（記録の「ペイント開いてみて」）', async () => {
  vi.stubEnv('SystemRoot','C:/Windows');
  api.launch.mockResolvedValue(undefined);
  api.topLevelWindows.mockReturnValueOnce([1]).mockReturnValue([1,2]);
  api.windowInfo.mockImplementation(hwnd => ({
    pid:hwnd === 2 ? 20 : 1, title:hwnd === 2 ? '無題 - ペイント' : '別の窓', className:hwnd === 2 ? 'MSPaintApp' : 'CabinetWClass',
    visible:true, iconic:false, cloaked:false, hung:false, rect:{},
  }));
  api.processPath.mockImplementation(pid => pid === 20 ? 'C:\\Windows\\System32\\mspaint.exe' : 'explorer.exe');
  const win = await launch('ペイント', AbortSignal.timeout(2000), { ...noScan, exists: () => true });
  expect(win).toMatchObject({ hwnd:2, title:'無題 - ペイント' });
  expect(api.launch).toHaveBeenCalledOnce();
  expect(api.launch.mock.calls[0][0].replace(/\\/g, '/')).toBe('C:/Windows/System32/mspaint.exe');
  expect(api.launch.mock.calls[0][1]).toBe('');
});

test('英語名「Paint」で mspaint.exe が無ければストアのペイントを AppsFolder から開く', async () => {
  vi.stubEnv('SystemRoot','C:/Windows');
  api.launch.mockResolvedValue(undefined);
  api.topLevelWindows.mockReturnValueOnce([1]).mockReturnValue([1,2]);
  api.windowInfo.mockImplementation(hwnd => ({
    pid:hwnd === 2 ? 21 : 1, title:hwnd === 2 ? 'ペイント' : '別の窓', className:hwnd === 2 ? 'ApplicationFrameWindow' : 'CabinetWClass',
    visible:true, iconic:false, cloaked:false, hung:false, rect:{},
  }));
  api.processPath.mockImplementation(pid => pid === 21 ? 'ApplicationFrameHost.exe' : 'explorer.exe');
  const win = await launch('Paint', AbortSignal.timeout(2000), {
    shortcuts: [], exists: () => false,
    startApps: async () => [{ kind:'uwp', name:'ペイント', appId:'Microsoft.Paint_8wekyb3d8bbwe!App' }],
  });
  expect(win).toMatchObject({ hwnd:2, title:'ペイント' });
  expect(api.launch).toHaveBeenCalledOnce();
  expect(api.launch.mock.calls[0][0].replace(/\\/g, '/')).toBe('C:/Windows/explorer.exe');
  expect(api.launch.mock.calls[0][1]).toBe('shell:AppsFolder\\Microsoft.Paint_8wekyb3d8bbwe!App');
});

test('一覧に無いアプリもスタートメニューのショートカットから開く', async () => {
  vi.stubEnv('SystemRoot','C:/Windows');
  api.shellOpen.mockResolvedValue(undefined);
  api.topLevelWindows.mockReturnValueOnce([1]).mockReturnValue([1,2]);
  api.windowInfo.mockImplementation(hwnd => ({
    pid:hwnd === 2 ? 30 : 1, title:hwnd === 2 ? '謎ツール' : '別の窓', className:hwnd === 2 ? 'NazoWindow' : 'CabinetWClass',
    visible:true, iconic:false, cloaked:false, hung:false, rect:{},
  }));
  api.processPath.mockImplementation(pid => pid === 30 ? 'C:\\Tools\\nazo.exe' : 'explorer.exe');
  const shortcut = { kind:'shortcut' as const, name:'謎ツール', path:'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\謎ツール.lnk' };
  const win = await launch('謎ツール', AbortSignal.timeout(2000), { ...noScan, shortcuts:[shortcut] });
  expect(win).toMatchObject({ hwnd:2, title:'謎ツール' });
  expect(api.shellOpen).toHaveBeenCalledWith(shortcut.path);
  expect(api.launch).not.toHaveBeenCalled();
});

test('名前から決まらないアプリは Windows の検索（Win+S）で探して開く。検索の窓を確かめてから打つ', async () => {
  vi.stubEnv('SystemRoot','C:/Windows');
  api.sendInput.mockReturnValue({ sent:1, error:0 });
  api.foreground.mockReturnValue(50);
  api.topLevelWindows.mockReturnValueOnce([1]).mockReturnValueOnce([1]).mockReturnValue([1,50,70]);
  api.windowInfo.mockImplementation(hwnd => {
    if (hwnd === 50) return { pid:60, title:'検索', className:'Windows.UI.Core.CoreWindow', visible:true, iconic:false, cloaked:false, hung:false, rect:{} };
    if (hwnd === 70) return { pid:70, title:'どこにもないアプリ', className:'AppWindow', visible:true, iconic:false, cloaked:false, hung:false, rect:{} };
    return { pid:1, title:'別の窓', className:'CabinetWClass', visible:true, iconic:false, cloaked:false, hung:false, rect:{} };
  });
  api.processPath.mockImplementation(pid => pid === 60 ? 'SearchHost.exe' : pid === 70 ? 'mystery.exe' : 'explorer.exe');
  const win = await launch('どこにもないアプリ', AbortSignal.timeout(3000), noScan);
  expect(win).toMatchObject({ hwnd:70, title:'どこにもないアプリ' });
  expect(api.sendInput).toHaveBeenCalledTimes(3);
  const first = api.sendInput.mock.calls[0][0];
  expect(first.map((i: { ki: { wVk: number } }) => i.ki.wVk)).toEqual([0x5B, 0x53, 0x53, 0x5B]);
  const typed = api.sendInput.mock.calls[1][0];
  expect(typed).toHaveLength('どこにもないアプリ'.length * 2);
  expect(typed[0].ki).toMatchObject({ wScan:'ど'.charCodeAt(0), dwFlags:4 });
  expect(api.sendInput.mock.calls[2][0].map((i: { ki: { wVk: number } }) => i.ki.wVk)).toEqual([0x0D, 0x0D]);
});

test('検索の窓が前面に出なければキーを打たない。手掛かりが無ければ未確認で終える', async () => {
  vi.stubEnv('SystemRoot','C:/Windows');
  api.sendInput.mockReturnValue({ sent:1, error:0 });
  api.foreground.mockReturnValue(1);
  api.topLevelWindows.mockReturnValue([1]);
  api.windowInfo.mockReturnValue({ pid:1, title:'別の窓', className:'CabinetWClass', visible:true, iconic:false, cloaked:false, hung:false, rect:{} });
  api.processPath.mockReturnValue('explorer.exe');
  await expect(launch('どこにもないアプリ', AbortSignal.timeout(3000), noScan)).rejects.toThrow('computer.openUnverified');
  expect(api.sendInput).toHaveBeenCalledOnce();
});

test('新しい窓が出なくても、同じアプリの窓が既にあればそれを返す。シェルの窓は数えない', async () => {
  vi.stubEnv('SystemRoot','C:/Windows');
  api.launch.mockResolvedValue(undefined);
  api.topLevelWindows.mockReturnValue([1]);
  api.windowInfo.mockReturnValue({ pid:40, title:'無題 - ペイント', className:'MSPaintApp', visible:true, iconic:false, cloaked:false, hung:false, rect:{} });
  api.processPath.mockReturnValue('mspaint.exe');
  const win = await launch('ペイント', AbortSignal.timeout(2000), {
    ...noScan, exists: () => true, waitMs: 1, search: async () => undefined,
  });
  expect(win).toMatchObject({ hwnd:1, title:'無題 - ペイント' });
});
