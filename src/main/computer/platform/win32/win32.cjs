'use strict';
// Pleiad desktop/computer/win32.cjs から窓・入力・画像に必要な部分を移植。
// 宣言の下書きは sshh12/windows-computer-use-mcp（MIT）の ctypes 版（NOTICE）。ハンドルは intptr_t（Number）で扱う。

const types = new WeakMap(); // koffi の型は名前がグローバルなので、同じ koffi では 1 回だけ定義する

function defineTypes(koffi) {
  if (types.has(koffi)) return types.get(koffi);
  const RECT = koffi.struct('ALB_CU_RECT', { left: 'int32_t', top: 'int32_t', right: 'int32_t', bottom: 'int32_t' });
  const POINT = koffi.struct('ALB_CU_POINT', { x: 'int32_t', y: 'int32_t' });
  const MOUSEINPUT = koffi.struct('ALB_CU_MOUSEINPUT', {
    dx: 'int32_t', dy: 'int32_t', mouseData: 'uint32_t', dwFlags: 'uint32_t', time: 'uint32_t', dwExtraInfo: 'uintptr_t',
  });
  const KEYBDINPUT = koffi.struct('ALB_CU_KEYBDINPUT', {
    wVk: 'uint16_t', wScan: 'uint16_t', dwFlags: 'uint32_t', time: 'uint32_t', dwExtraInfo: 'uintptr_t',
  });
  const HARDWAREINPUT = koffi.struct('ALB_CU_HARDWAREINPUT', { uMsg: 'uint32_t', wParamL: 'uint16_t', wParamH: 'uint16_t' });
  const INPUT = koffi.struct('ALB_CU_INPUT', { type: 'uint32_t', u: koffi.union({ mi: MOUSEINPUT, ki: KEYBDINPUT, hi: HARDWAREINPUT }) });
  // 最後に人が入力した時刻（GetLastInputInfo）
  const LASTINPUTINFO = koffi.struct('ALB_PLY_LASTINPUTINFO', { cbSize: 'uint32_t', dwTime: 'uint32_t' });
  const STARTUP = koffi.struct('ALB_CU_STARTUPINFOW', {
    cb: 'uint32_t', lpReserved: 'void *', lpDesktop: 'void *', lpTitle: 'void *',
    dwX: 'uint32_t', dwY: 'uint32_t', dwXSize: 'uint32_t', dwYSize: 'uint32_t',
    dwXCountChars: 'uint32_t', dwYCountChars: 'uint32_t', dwFillAttribute: 'uint32_t',
    dwFlags: 'uint32_t', wShowWindow: 'uint16_t', cbReserved2: 'uint16_t', lpReserved2: 'void *',
    hStdInput: 'intptr_t', hStdOutput: 'intptr_t', hStdError: 'intptr_t',
  });
  koffi.struct('ALB_CU_PROCESS_INFORMATION', { process: 'intptr_t', thread: 'intptr_t', pid: 'uint32_t', tid: 'uint32_t' });
  const SHELLEXECUTEINFO = koffi.struct('ALB_CU_SHELLEXECUTEINFOW', {
    cbSize: 'uint32_t', fMask: 'uint32_t', hwnd: 'intptr_t',
    lpVerb: 'str16', lpFile: 'str16', lpParameters: 'str16', lpDirectory: 'str16',
    nShow: 'int32_t', hInstApp: 'intptr_t', lpIDList: 'void *', lpClass: 'str16',
    hkeyClass: 'intptr_t', dwHotKey: 'uint32_t', hIcon: 'intptr_t', hProcess: 'intptr_t',
  });
  const defined = { RECT, POINT, INPUT, LASTINPUTINFO, STARTUP, SHELLEXECUTEINFO };
  types.set(koffi, defined);
  return defined;
}

const GW_HWNDNEXT = 2;
const GWL_EXSTYLE = -20;
const text = (buf, chars) => buf.toString('utf16le', 0, Math.max(0, chars) * 2);
/** @param koffi require('koffi') */
function createWin32(koffi) {
  const t = defineTypes(koffi);
  const user32 = koffi.load('user32.dll');
  const gdi32 = koffi.load('gdi32.dll');
  const kernel32 = koffi.load('kernel32.dll');
  const dwmapi = koffi.load('dwmapi.dll');
  const shell32 = koffi.load('shell32.dll');
  const f = {
    GetSystemMetrics: user32.func('int __stdcall GetSystemMetrics(int index)'),
    GetAsyncKeyState: user32.func('int16_t __stdcall GetAsyncKeyState(int key)'),
    GetCursorPos: user32.func('bool __stdcall GetCursorPos(_Out_ ALB_CU_POINT *pt)'),
    WindowFromPoint: user32.func('intptr_t __stdcall WindowFromPoint(ALB_CU_POINT pt)'),
    GetAncestor: user32.func('intptr_t __stdcall GetAncestor(intptr_t hwnd, uint32_t flags)'),
    GetForegroundWindow: user32.func('intptr_t __stdcall GetForegroundWindow()'),
    SetForegroundWindow: user32.func('bool __stdcall SetForegroundWindow(intptr_t hwnd)'),
    BringWindowToTop: user32.func('bool __stdcall BringWindowToTop(intptr_t hwnd)'),
    AttachThreadInput: user32.func('bool __stdcall AttachThreadInput(uint32_t from, uint32_t to, bool attach)'),
    ShowWindow: user32.func('bool __stdcall ShowWindow(intptr_t hwnd, int32_t cmd)'),
    GetWindowThreadProcessId: user32.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t hwnd, _Out_ uint32_t *pid)'),
    GetWindowTextW: user32.func('int __stdcall GetWindowTextW(intptr_t hwnd, _Out_ uint8_t *buf, int max)'),
    GetClassNameW: user32.func('int __stdcall GetClassNameW(intptr_t hwnd, _Out_ uint8_t *buf, int max)'),
    GetWindowLongPtrW: user32.func('intptr_t __stdcall GetWindowLongPtrW(intptr_t hwnd, int index)'),
    IsWindowVisible: user32.func('bool __stdcall IsWindowVisible(intptr_t hwnd)'),
    IsWindowEnabled: user32.func('bool __stdcall IsWindowEnabled(intptr_t hwnd)'),
    IsIconic: user32.func('bool __stdcall IsIconic(intptr_t hwnd)'),
    GetLastActivePopup: user32.func('intptr_t __stdcall GetLastActivePopup(intptr_t hwnd)'),
    IsHungAppWindow: user32.func('bool __stdcall IsHungAppWindow(intptr_t hwnd)'),
    GetWindowRect: user32.func('bool __stdcall GetWindowRect(intptr_t hwnd, _Out_ ALB_CU_RECT *rc)'),
    GetTopWindow: user32.func('intptr_t __stdcall GetTopWindow(intptr_t hwnd)'),
    GetWindow: user32.func('intptr_t __stdcall GetWindow(intptr_t hwnd, uint32_t cmd)'),
    GetDC: user32.func('intptr_t __stdcall GetDC(intptr_t hwnd)'),
    ReleaseDC: user32.func('int __stdcall ReleaseDC(intptr_t hwnd, intptr_t hdc)'),
    SendInput: user32.func('uint32_t __stdcall SendInput(uint32_t n, ALB_CU_INPUT *inputs, int size)'),
    GetLastInputInfo: user32.func('bool __stdcall GetLastInputInfo(_Inout_ ALB_PLY_LASTINPUTINFO *info)'),
    GetTickCount: kernel32.func('uint32_t __stdcall GetTickCount()'),
    GetCurrentThreadId: kernel32.func('uint32_t __stdcall GetCurrentThreadId()'),
    CreateCompatibleDC: gdi32.func('intptr_t __stdcall CreateCompatibleDC(intptr_t hdc)'),
    CreateCompatibleBitmap: gdi32.func('intptr_t __stdcall CreateCompatibleBitmap(intptr_t hdc, int w, int h)'),
    SelectObject: gdi32.func('intptr_t __stdcall SelectObject(intptr_t hdc, intptr_t obj)'),
    DeleteObject: gdi32.func('bool __stdcall DeleteObject(intptr_t obj)'),
    DeleteDC: gdi32.func('bool __stdcall DeleteDC(intptr_t hdc)'),
    GetDIBits: gdi32.func('int __stdcall GetDIBits(intptr_t hdc, intptr_t bmp, uint32_t start, uint32_t lines, _Out_ uint8_t *bits, _Inout_ uint8_t *bmi, uint32_t usage)'),
    DwmGetWindowAttribute: dwmapi.func('int32_t __stdcall DwmGetWindowAttribute(intptr_t hwnd, uint32_t attr, _Out_ uint32_t *value, uint32_t size)'),
    CreateProcessW: kernel32.func('int __stdcall CreateProcessW(str16, void *, void *, void *, int, uint32_t, void *, str16, ALB_CU_STARTUPINFOW *, _Out_ ALB_CU_PROCESS_INFORMATION *)'),
    OpenProcess: kernel32.func('intptr_t __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)'),
    CloseHandle: kernel32.func('bool __stdcall CloseHandle(intptr_t h)'),
    QueryFullProcessImageNameW: kernel32.func('bool __stdcall QueryFullProcessImageNameW(intptr_t h, uint32_t flags, _Out_ uint8_t *buf, _Inout_ uint32_t *len)'),
    GetLastError: kernel32.func('uint32_t __stdcall GetLastError()'),
    PrintWindow: user32.func('bool __stdcall PrintWindow(intptr_t hwnd,intptr_t hdc,uint32_t flags)'),
    ShellExecuteExW: shell32.func('bool __stdcall ShellExecuteExW(_Inout_ ALB_CU_SHELLEXECUTEINFOW *info)'),
    // Pleiad desktop/computer/win32.cjs の宣言（窓の Z 順。setTopmost が使う）
    SetWindowPos: user32.func('bool __stdcall SetWindowPos(intptr_t hwnd, intptr_t after, int x, int y, int cx, int cy, uint32_t flags)'),
  };

  const callAsync = (fn, ...args) => new Promise((resolve, reject) => fn.async(...args, (err, res) => (err ? reject(err) : resolve(res))));
  const num = v => Number(v);
  const lastError = () => f.GetLastError();
  // 対象の窓だけを描かせる。前に重なった別の窓の内容は取得しない。
  async function captureRect(hwnd, width, height) {
    const screen = f.GetDC(0);
    if (!screen) throw new Error('GetDC failed');
    let mem = 0, bmp = 0, old = 0;
    try {
      mem = f.CreateCompatibleDC(screen);
      bmp = f.CreateCompatibleBitmap(screen, width, height);
      if (!mem || !bmp) throw new Error('CreateCompatibleBitmap failed');
      old = f.SelectObject(mem, bmp);
      if (!await callAsync(f.PrintWindow, hwnd, mem, 2)) throw new Error('PrintWindow failed');
      f.SelectObject(mem, old);
      old = 0;
      const bmi = Buffer.alloc(40);
      bmi.writeUInt32LE(40, 0); bmi.writeInt32LE(width, 4); bmi.writeInt32LE(-height, 8); bmi.writeUInt16LE(1, 12); bmi.writeUInt16LE(32, 14);
      const bgra = Buffer.alloc(width * height * 4);
      const lines = await callAsync(f.GetDIBits, mem, bmp, 0, height, bgra, bmi, 0);
      if (lines !== height) throw new Error(`GetDIBits returned ${lines}`);
      return { width, height, bgra };
    } finally {
      if (old) f.SelectObject(mem, old);
      if (bmp) f.DeleteObject(bmp);
      if (mem) f.DeleteDC(mem);
      f.ReleaseDC(0, screen);
    }
  }

  function windowInfo(hwnd) {
    const pid = [0];
    f.GetWindowThreadProcessId(hwnd, pid);
    const hung = !!f.IsHungAppWindow(hwnd);
    let title = '', className = '';
    if (!hung) {
      const buf = Buffer.alloc(1024);
      title = text(buf, f.GetWindowTextW(hwnd, buf, 512));
    }
    const cbuf = Buffer.alloc(512);
    className = text(cbuf, f.GetClassNameW(hwnd, cbuf, 256));
    const cloaked = [0];
    let isCloaked = false;
    try { isCloaked = f.DwmGetWindowAttribute(hwnd, 14, cloaked, 4) === 0 && cloaked[0] !== 0; } catch { /* DWM が無ければ見えている扱い */ }
    const rc = {};
    const rect = f.GetWindowRect(hwnd, rc) ? { left: rc.left, top: rc.top, right: rc.right, bottom: rc.bottom } : null;
    return { hwnd: num(hwnd), pid: pid[0], title, className, exStyle: Number(BigInt.asUintN(32, BigInt(f.GetWindowLongPtrW(hwnd, GWL_EXSTYLE)))),
      visible: !!f.IsWindowVisible(hwnd), enabled: !!f.IsWindowEnabled(hwnd), iconic: !!f.IsIconic(hwnd), cloaked: isCloaked, hung, rect };
  }

  function walk(first, step) {
    const out = [];
    for (let h = first, n = 0; h && n < 4000; h = step(h), n++) out.push(num(h));
    return out;
  }

  function withProcess(pid, access, fn) {
    const h = f.OpenProcess(access, false, pid);
    if (!h) return { opened: false, error: lastError() };
    try { return { opened: true, value: fn(h) }; } finally { f.CloseHandle(h); }
  }

  return {
    cursor() { const p = {}; if (!f.GetCursorPos(p)) throw new Error(`GetCursorPos failed (${lastError()})`); return { x: p.x, y: p.y }; },
    captureRect,
    windowAt: (x, y) => num(f.WindowFromPoint({ x, y })),
    rootOf: hwnd => num(f.GetAncestor(hwnd, 2)), // GA_ROOT
    foreground: () => num(f.GetForegroundWindow()),
    ownerOf: hwnd => num(f.GetWindow(hwnd, 4)), // GW_OWNER
    lastActivePopup: hwnd => num(f.GetLastActivePopup(hwnd)),
    /** 窓を前に出す 1 手。前に出たかは foreground() で確かめる。前面の制限を越えられる範囲で、今の前面のスレッドに入力処理をつないでから頼む */
    activate(hwnd) {
      const pid = [0];
      const current = f.GetCurrentThreadId();
      const foreground = f.GetForegroundWindow();
      const foregroundThread = foreground ? f.GetWindowThreadProcessId(foreground, pid) : 0;
      let attached = false;
      try {
        if (foregroundThread && foregroundThread !== current) attached = !!f.AttachThreadInput(current, foregroundThread, true);
        if (f.IsIconic(hwnd)) f.ShowWindow(hwnd, 9); // SW_RESTORE
        const ok = !!f.SetForegroundWindow(hwnd);
        if (ok) f.BringWindowToTop(hwnd);
        return ok;
      } finally {
        if (attached) f.AttachThreadInput(current, foregroundThread, false);
      }
    },
    // STARTF_USESHOWWINDOW / SW_SHOWNOACTIVATE。人の入力先を切り替えずに起動を依頼する。
    async launch(exe, args, env, cwd) {
      const command = Buffer.from('"' + exe + '" ' + args + '\0', 'utf16le');
      const block = Buffer.from(Object.keys(env).sort().map(k => k + '=' + env[k]).join('\0') + '\0\0', 'utf16le');
      const pi = {};
      if (!await callAsync(f.CreateProcessW, exe, command, null, null, 0, 0x08000400, block, cwd,
        { cb: koffi.sizeof(t.STARTUP), dwFlags: 1, wShowWindow: 4 }, pi)) throw new Error('computer.launch');
      f.CloseHandle(pi.thread);
      f.CloseHandle(pi.process);
    },
    // スタートメニューの .lnk をシェルに開かせる（SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC, SW_SHOWNOACTIVATE）。
    async shellOpen(file) {
      const info = { cbSize: koffi.sizeof(t.SHELLEXECUTEINFO), fMask: 0x140, hwnd: 0, lpVerb: null, lpFile: file,
        lpParameters: null, lpDirectory: null, nShow: 4 };
      const ok = await callAsync(f.ShellExecuteExW, info);
      if (info.hProcess) f.CloseHandle(info.hProcess);
      if (!ok) throw new Error('computer.launch');
    },
    windowInfo,
    // Pleiad desktop/computer/win32.cjs の setTopmost。最前面（HWND_TOPMOST -1）に置く・外す（HWND_NOTOPMOST -2）。
    // 位置・大きさ・前面は変えない（SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE）。置いてすぐ外すと、焦点を取らずに窓の一番上に来る
    setTopmost: (hwnd, on) => !!f.SetWindowPos(hwnd, on ? -1 : -2, 0, 0, 0, 0, 0x2 | 0x1 | 0x10),
    topLevelWindows: () => walk(f.GetTopWindow(0), h => f.GetWindow(h, GW_HWNDNEXT)),
    processPath(pid) {
      const r = withProcess(pid, 0x1000, h => {
        const buf = Buffer.alloc(2 * 1040), len = [1040];
        return f.QueryFullProcessImageNameW(h, 0, buf, len) ? text(buf, len[0]) : null;
      });
      return r.opened ? r.value : null;
    },
    /** inputs: { type, ki?: {wVk,wScan,dwFlags,time,dwExtraInfo}, mi?: {dx,dy,mouseData,dwFlags,time,dwExtraInfo} }[] */
    sendInput(inputs) {
      if (!inputs.length) return { sent: 0, error: 0 };
      const events = inputs.map(i => ({ type: i.type, u: i.ki ? { ki: i.ki } : { mi: i.mi } }));
      const sent = f.SendInput(events.length, events, koffi.sizeof(t.INPUT));
      return { sent, error: sent === events.length ? 0 : lastError() };
    },
    virtualBounds() {
      const [x, y, w, h] = [76, 77, 78, 79].map(i => f.GetSystemMetrics(i));
      return { x, y, w, h };
    },
    now: () => f.GetTickCount(),
    // 長押し中のドラッグや修飾キーと AI のクリックを混ぜない。
    holding() {
      return [1, 2, 4, 5, 6, 16, 17, 18, 91, 92].some(key => f.GetAsyncKeyState(key) & 0x8000);
    },
    inputTick() {
      const info = { cbSize: koffi.sizeof(t.LASTINPUTINFO), dwTime: 0 };
      if (!f.GetLastInputInfo(info)) throw new Error('GetLastInputInfo failed');
      return info.dwTime;
    },
  };
}
module.exports = { createWin32 };
