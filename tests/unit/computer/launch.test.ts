import { afterEach, expect, test, vi } from 'vitest';
import { buttons, launch, looksLikeCommand, resolveExeName, splitCommand } from '../../../src/main/computer/platform/win32/launch';
import { Apps } from '../../../src/main/computer/operations';

const api = vi.hoisted(() => ({
  launch:vi.fn(), shellOpen:vi.fn(), topLevelWindows:vi.fn(), windowInfo:vi.fn(), processPath:vi.fn(),
  elements:vi.fn(), act:vi.fn(), windows:vi.fn(), close:vi.fn(), foreground:vi.fn(), sendInput:vi.fn(),
}));
vi.mock('../../../src/main/computer/platform/win32/index', () => ({win32:()=>api, windowsDesktop:api}));
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

const noScan = { shortcuts: [], startApps: async () => [] };
function scriptOf(args: string) {
  const match = /-EncodedCommand (\S+)/.exec(args);
  return match ? Buffer.from(match[1], 'base64').toString('utf16le') : '';
}
const win2 = (title = '無題 - ペイント', exe = 'C:\\Windows\\System32\\mspaint.exe', pid = 20) => {
  api.windowInfo.mockImplementation(hwnd => ({
    pid: hwnd === 2 ? pid : 1, title: hwnd === 2 ? title : '別の窓', className: hwnd === 2 ? 'MSPaintApp' : 'CabinetWClass',
    visible: true, iconic: false, cloaked: false, hung: false, rect: {},
  }));
  api.processPath.mockImplementation(p => p === pid ? exe : 'explorer.exe');
};

test('既存のファイルのパスはファイルの関連付け（ShellExecuteEx）で開き、新しい窓を確認して返す。鍵は渡さない', async () => {
  vi.stubEnv('SystemRoot','C:/Windows');
  vi.stubEnv('FIREWORKS_API_KEY','test-only');
  api.shellOpen.mockResolvedValue(undefined);
  api.topLevelWindows.mockReturnValueOnce([1]).mockReturnValue([1,2]);
  win2('メモ - メモ帳', 'notepad.exe');
  const win = await launch('C:\\Temp\\メモ.txt', AbortSignal.timeout(2000), { ...noScan, exists: p => p === 'C:\\Temp\\メモ.txt' });
  expect(win).toMatchObject({ hwnd:2, title:'メモ - メモ帳' });
  expect(api.shellOpen).toHaveBeenCalledExactlyOnceWith('C:\\Temp\\メモ.txt');
  expect(api.launch).not.toHaveBeenCalled();
  const apps = new Apps(api);
  const id = apps.remember(win);
  expect(apps.target(id)).toBe(win);
});

test('URL や ms-settings: などの URI もシェルで開く', async () => {
  vi.stubEnv('SystemRoot','C:/Windows');
  api.shellOpen.mockResolvedValue(undefined);
  api.topLevelWindows.mockReturnValueOnce([1]).mockReturnValue([1,2]);
  win2('設定', 'SystemSettings.exe', 22);
  const win = await launch('ms-settings:display', AbortSignal.timeout(2000), noScan);
  expect(win).toMatchObject({ hwnd:2 });
  expect(api.shellOpen).toHaveBeenCalledExactlyOnceWith('ms-settings:display');
});

test('コマンドは PowerShell の Start-Process で実行ファイルと引数に分けて開く', async () => {
  vi.stubEnv('SystemRoot','C:/Windows');
  vi.stubEnv('FIREWORKS_API_KEY','test-only');
  api.launch.mockResolvedValue(undefined);
  api.topLevelWindows.mockReturnValueOnce([1]).mockReturnValue([1,2]);
  win2('メモ - メモ帳', 'notepad.exe');
  const win = await launch('notepad.exe C:\\Temp\\メモ.txt', AbortSignal.timeout(2000), noScan);
  expect(win).toMatchObject({ hwnd:2 });
  expect(api.launch).toHaveBeenCalledOnce();
  const [exe, args, env] = api.launch.mock.calls[0];
  expect(exe.replace(/\\/g, '/')).toBe('C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe');
  expect(scriptOf(args)).toBe("Start-Process -FilePath 'notepad.exe' -ArgumentList 'C:\\Temp\\メモ.txt'");
  expect(env).not.toHaveProperty('FIREWORKS_API_KEY');
});

test('引用符で囲んだパスと引数、コマンドか名前かの判定を分ける', () => {
  expect(splitCommand('"C:\\Program Files\\App\\app.exe" --open "a b"')).toEqual({ file: 'C:\\Program Files\\App\\app.exe', args: '--open "a b"' });
  expect(splitCommand('mspaint')).toEqual({ file: 'mspaint', args: '' });
  expect(looksLikeCommand('C:\\Windows\\notepad.exe', () => false)).toBe(true);
  expect(looksLikeCommand('notepad.exe C:\\a.txt', () => false)).toBe(true);
  expect(looksLikeCommand('https://example.com', () => false)).toBe(true);
  expect(looksLikeCommand('ms-settings:', () => false)).toBe(true);
  expect(looksLikeCommand('mspaint', () => false)).toBe(false);
  expect(looksLikeCommand('ペイント', () => false)).toBe(false);
  expect(looksLikeCommand('Visual Studio Code', () => false)).toBe(false);
});

test('単なる名前は固定の一覧を使わず、スタートメニューのショートカットから開く', async () => {
  vi.stubEnv('SystemRoot','C:/Windows');
  api.shellOpen.mockResolvedValue(undefined);
  api.topLevelWindows.mockReturnValueOnce([1]).mockReturnValue([1,2]);
  win2('謎ツール', 'C:\\Tools\\nazo.exe', 30);
  const shortcut = { kind:'shortcut' as const, name:'謎ツール', path:'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\謎ツール.lnk' };
  const win = await launch('謎ツール', AbortSignal.timeout(2000), { ...noScan, shortcuts:[shortcut] });
  expect(win).toMatchObject({ hwnd:2, title:'謎ツール' });
  expect(api.shellOpen).toHaveBeenCalledWith(shortcut.path);
  expect(api.launch).not.toHaveBeenCalled();
});

test('ショートカットが無ければストアアプリ（Get-StartApps の一覧）から AppsFolder で開く', async () => {
  vi.stubEnv('SystemRoot','C:/Windows');
  api.launch.mockResolvedValue(undefined);
  api.topLevelWindows.mockReturnValueOnce([1]).mockReturnValue([1,2]);
  win2('ペイント', 'ApplicationFrameHost.exe', 21);
  const win = await launch('ペイント', AbortSignal.timeout(2000), {
    shortcuts: [], exists: () => false,
    startApps: async () => [{ kind:'uwp', name:'ペイント', appId:'Microsoft.Paint_8wekyb3d8bbwe!App' }],
  });
  expect(win).toMatchObject({ hwnd:2, title:'ペイント' });
  expect(api.launch).toHaveBeenCalledOnce();
  expect(api.launch.mock.calls[0][0].replace(/\\/g, '/')).toBe('C:/Windows/explorer.exe');
  expect(api.launch.mock.calls[0][1]).toBe('shell:AppsFolder\\Microsoft.Paint_8wekyb3d8bbwe!App');
  expect(api.sendInput).not.toHaveBeenCalled();
});

test('名前が一覧に無ければ Start-Process に名前を渡す（PATH・App Paths に任せる）', async () => {
  vi.stubEnv('SystemRoot','C:/Windows');
  api.launch.mockResolvedValue(undefined);
  api.topLevelWindows.mockReturnValueOnce([1]).mockReturnValue([1,2]);
  win2();
  const win = await launch('mspaint', AbortSignal.timeout(2000), noScan);
  expect(win).toMatchObject({ hwnd:2 });
  expect(api.launch).toHaveBeenCalledOnce();
  expect(scriptOf(api.launch.mock.calls[0][1])).toBe("Start-Process -FilePath 'mspaint'");
});

test('名前から決まらないアプリは Windows の検索（Win+S）で探して開く。検索の窓を確かめてから打つ', async () => {
  vi.stubEnv('SystemRoot','C:/Windows');
  api.launch.mockResolvedValue(undefined);
  api.sendInput.mockReturnValue({ sent:1, error:0 });
  api.foreground.mockReturnValue(50);
  api.topLevelWindows.mockImplementation(() => {
    const entered = (api.sendInput.mock.calls as unknown[][]).some(call => {
      const inputs = call[0] as { ki?: { wVk?: number } }[] | undefined;
      return inputs?.length === 2 && inputs[0]?.ki?.wVk === 0x0D;
    });
    return entered ? [1,50,70] : [1];
  });
  api.windowInfo.mockImplementation(hwnd => {
    if (hwnd === 50) return { pid:60, title:'検索', className:'Windows.UI.Core.CoreWindow', visible:true, iconic:false, cloaked:false, hung:false, rect:{} };
    if (hwnd === 70) return { pid:70, title:'どこにもないアプリ', className:'AppWindow', visible:true, iconic:false, cloaked:false, hung:false, rect:{} };
    return { pid:1, title:'別の窓', className:'CabinetWClass', visible:true, iconic:false, cloaked:false, hung:false, rect:{} };
  });
  api.processPath.mockImplementation(pid => pid === 60 ? 'SearchHost.exe' : pid === 70 ? 'mystery.exe' : 'explorer.exe');
  const win = await launch('どこにもないアプリ', AbortSignal.timeout(3000), { ...noScan, waitMs: 1 });
  expect(win).toMatchObject({ hwnd:70, title:'どこにもないアプリ' });
  // 打鍵の要らない Start-Process を先に試し、それでも窓が確かめられないときだけ検索窓に打つ。
  expect(api.launch).toHaveBeenCalledOnce();
  expect(api.launch.mock.invocationCallOrder[0]).toBeLessThan(api.sendInput.mock.invocationCallOrder[0]);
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
  api.launch.mockResolvedValue(undefined);
  api.sendInput.mockReturnValue({ sent:1, error:0 });
  api.foreground.mockReturnValue(1);
  api.topLevelWindows.mockReturnValue([1]);
  api.windowInfo.mockReturnValue({ pid:1, title:'別の窓', className:'CabinetWClass', visible:true, iconic:false, cloaked:false, hung:false, rect:{} });
  api.processPath.mockReturnValue('explorer.exe');
  await expect(launch('どこにもないアプリ', AbortSignal.timeout(3000), { ...noScan, waitMs: 1 })).rejects.toThrow('computer.openUnverified');
  expect(api.sendInput).toHaveBeenCalledOnce();
});

test('新しい窓が出なくても、同じアプリの窓が既にあればそれを返す。停止後は起動しない', async () => {
  vi.stubEnv('SystemRoot','C:/Windows');
  api.launch.mockResolvedValue(undefined);
  api.topLevelWindows.mockReturnValue([1]);
  api.windowInfo.mockReturnValue({ pid:40, title:'無題 - ペイント', className:'MSPaintApp', visible:true, iconic:false, cloaked:false, hung:false, rect:{} });
  api.processPath.mockReturnValue('mspaint.exe');
  const win = await launch('ペイント', AbortSignal.timeout(2000), {
    ...noScan, waitMs: 1, search: async () => undefined,
  });
  expect(win).toMatchObject({ hwnd:1, title:'無題 - ペイント' });
  await expect(launch('ペイント', AbortSignal.abort())).rejects.toThrow();
});

test('実行ファイル名が分かる名前（explorer・calc・mspaint）は Start-Process を先に使い、検索窓に打たない', async () => {
  vi.stubEnv('SystemRoot', 'C:/Windows');
  expect(resolveExeName('explorer', 'C:/Windows', p => p.replace(/\\/g, '/') === 'C:/Windows/explorer.exe')).toBe(true);
  expect(resolveExeName('calc', 'C:/Windows', p => p.replace(/\\/g, '/') === 'C:/Windows/System32/calc.exe')).toBe(true);
  expect(resolveExeName('mspaint', 'C:/Windows', p => p.replace(/\\/g, '/') === 'C:/Windows/System32/mspaint.exe')).toBe(true);
  expect(resolveExeName('どこにもない', 'C:/Windows', () => false)).toBe(false);
  for (const [name, exe] of [['explorer.exe', 'C:\\Windows\\explorer.exe'], ['calc.exe', 'C:\\Windows\\System32\\calc.exe'], ['mspaint', 'C:\\Windows\\System32\\mspaint.exe']] as const) {
    api.launch.mockReset().mockResolvedValue(undefined);
    api.sendInput.mockReset().mockReturnValue({ sent: 1, error: 0 });
    api.foreground.mockReset().mockReturnValue(1);
    api.topLevelWindows.mockReset().mockReturnValueOnce([1]).mockReturnValue([1, 2]);
    win2('計算機', exe, 20);
    const exists = (p: string) => p.replace(/\\/g, '/').toLowerCase() === ('C:/Windows/System32/' + name.replace(/\.exe$/i, '') + '.exe').toLowerCase()
      || p.replace(/\\/g, '/').toLowerCase() === ('C:/Windows/' + name.replace(/\.exe$/i, '') + '.exe').toLowerCase();
    const win = await launch(name, AbortSignal.timeout(2000), { ...noScan, exists, waitMs: 1 });
    expect(win).toMatchObject({ hwnd: 2 });
    expect(api.launch).toHaveBeenCalledOnce();
    expect(scriptOf(api.launch.mock.calls[0][1])).toBe(`Start-Process -FilePath '${name.replace(/\.exe$/i, '') === 'mspaint' ? 'mspaint' : name}'`);
    expect(api.sendInput).not.toHaveBeenCalled();
  }
});

test('Start-Process で窓を確かめられなくても、実行ファイル名・コマンドは検索窓に打ち込まず未確認で終える', async () => {
  vi.stubEnv('SystemRoot', 'C:/Windows');
  api.launch.mockResolvedValue(undefined);
  api.sendInput.mockReturnValue({ sent: 1, error: 0 });
  api.foreground.mockReturnValue(1);
  api.topLevelWindows.mockReturnValue([1]);
  api.windowInfo.mockReturnValue({ pid: 1, title: '別の窓', className: 'CabinetWClass', visible: true, iconic: false, cloaked: false, hung: false, rect: {} });
  api.processPath.mockReturnValue('notepad.exe');
  await expect(launch('explorer.exe', AbortSignal.timeout(3000), { ...noScan, waitMs: 1 })).rejects.toThrow('computer.openUnverified');
  expect(api.launch).toHaveBeenCalledOnce();
  expect(api.sendInput).not.toHaveBeenCalled();
});

test('前面が Albireo の窓のときは、検索窓が残っていてもキーを打たず未確認で終える', async () => {
  vi.stubEnv('SystemRoot', 'C:/Windows');
  api.launch.mockResolvedValue(undefined);
  api.sendInput.mockReturnValue({ sent: 1, error: 0 });
  api.foreground.mockReturnValue(5);
  api.topLevelWindows.mockReturnValue([1, 5, 50]);
  api.windowInfo.mockImplementation(hwnd => {
    if (hwnd === 5) return { pid: process.pid, title: 'Albireo', className: 'Chrome_WidgetWin_1', visible: true, iconic: false, cloaked: false, hung: false, rect: {} };
    if (hwnd === 50) return { pid: 60, title: '検索', className: 'Windows.UI.Core.CoreWindow', visible: true, iconic: false, cloaked: false, hung: false, rect: {} };
    return { pid: 1, title: '別の窓', className: 'CabinetWClass', visible: true, iconic: false, cloaked: false, hung: false, rect: {} };
  });
  api.processPath.mockImplementation(pid => pid === 60 ? 'SearchHost.exe' : 'explorer.exe');
  await expect(launch('どこにもないアプリ', AbortSignal.timeout(3000), { ...noScan, waitMs: 1 })).rejects.toThrow('computer.openUnverified');
  // Win+S の1回だけ。検索窓に焦点が無いので、文字も Enter も送らない。
  expect(api.sendInput).toHaveBeenCalledOnce();
  expect(api.sendInput.mock.calls[0][0].map((i: { ki: { wVk: number } }) => i.ki.wVk)).toEqual([0x5B, 0x53, 0x53, 0x5B]);
});

test('電卓では許可した整数と演算子だけを UIA のボタン番号に変換する', () => {
  expect(buttons('１２ × 34')).toEqual(['num1Button','num2Button','multiplyButton','num3Button','num4Button','equalButton']);
  expect(buttons('12/34')[2]).toBe('divideButton');
  for (const invalid of ['','score','12+3+4','12*3;close','12/Infinity']) {
    expect(() => buttons(invalid)).toThrow('computer.expression');
  }
});
