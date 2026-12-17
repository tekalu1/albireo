import { afterEach, expect, test, vi } from 'vitest';
import { buttons, launch, matches } from '../../../src/main/computer/platform/win32/launch';
import { Apps } from '../../../src/main/computer/operations';

const api = vi.hoisted(() => ({
  launch:vi.fn(), topLevelWindows:vi.fn(), windowInfo:vi.fn(), processPath:vi.fn(),
  elements:vi.fn(), act:vi.fn(), windows:vi.fn(), close:vi.fn(),
}));
vi.mock('../../../src/main/computer/platform/win32/index', () => ({win32:()=>api, windowsDesktop:api}));
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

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
