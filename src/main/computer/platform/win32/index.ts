import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import koffi from 'koffi';
import { helperEnvironment } from '../../env';
import type { ActionResult, Desktop, Element, WindowTarget } from '../types';
import { createWin32 } from './win32.cjs';
import script from './win32-uia.ps1?raw';

/** UI Automation の頼み 1 回の上限。Pleiad の desktop/chrome-os/win32-uia.cjs の DEFAULT_TIMEOUT_MS と同じ */
const UIA_TIMEOUT_MS = 20_000;

let native: ReturnType<typeof createWin32> | undefined;
export const win32 = () => native ??= createWin32(koffi);

export function validWindow(target: WindowTarget) {
  const w = win32().windowInfo(target.hwnd);
  if (target.pid === process.pid || target.pid !== w.pid || w.title !== target.title ||
    !w.visible || w.iconic || w.hung || w.cloaked || !w.rect) throw new Error('computer.windowChanged');
  return w.rect;
}

function windows(): WindowTarget[] {
  const api = win32();
  return api.topLevelWindows().flatMap(hwnd => {
    const w = api.windowInfo(hwnd);
    if (!w.visible || w.cloaked || w.hung || w.iconic || !w.title || !w.pid || w.pid === process.pid ||
      !w.rect || ['Progman','WorkerW','Shell_TrayWnd'].includes(w.className)) return [];
    // 人が使うブラウザーを UIA や実マウスで操作しない。Web は専用のセッションだけにする。
    const exe = api.processPath(w.pid);
    if (exe && /[\\/](?:chrome|msedge|firefox|opera|brave|vivaldi|arc)\.exe$/i.test(exe)) return [];
    return [{ hwnd, pid: w.pid, title: w.title, rect: w.rect, app: exe ? basename(exe) : undefined }];
  });
}

function notForeground() {
  return new Error('computer.notForeground: 対象の窓が背面です。computer_focus_window で前面に出し、computer_elements で取り直してください。');
}

class Automation {
  private worker?: ChildProcessWithoutNullStreams;
  private pending?: (reply?: string) => void;

  close() {
    const child = this.worker;
    this.worker = undefined;
    child?.kill();
    this.pending?.();
  }

  private start() {
    const exe = join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    // スクリプト全体の UTF-16 / Base64 は Windows のコマンド行の上限を超える。最初の行だけで初期化する。
    const start = '[Console]::InputEncoding=[Text.UTF8Encoding]::new($false); ' +
      '& ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::ReadLine()))))';
    const child = spawn(exe, ['-MTA','-NoLogo','-NoProfile','-NonInteractive','-Command', start],
      { env: helperEnvironment(), windowsHide: true });
    this.worker = child;
    const failed = () => { if (this.worker === child) this.close(); };
    child.on('error', failed).on('exit', failed);
    child.stdin.on('error', failed);
    child.stdin.write(Buffer.from(script).toString('base64') + '\n');
    child.stderr.resume();
    createInterface({input: child.stdout}).on('line', line => {
      if (this.worker === child) this.pending?.(line);
    });
    return child;
  }

  request(win: WindowTarget, data: object, signal: AbortSignal) {
    signal.throwIfAborted();
    validWindow(win);
    if (this.pending) throw new Error('computer.busy');
    const child = this.worker ?? this.start();
    return new Promise<ActionResult & { list?: Element[] }>((resolve, reject) => {
      const cancel = () => this.close();
      const timer = setTimeout(cancel, UIA_TIMEOUT_MS);
      signal.addEventListener('abort', cancel, { once: true });
      this.pending = line => {
        this.pending = undefined;
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        try {
          const reply = line && JSON.parse(line);
          if (reply?.background) return reject(notForeground());
          if (reply?.stale) return reject(new Error('computer.windowChanged'));
          if (reply?.ok) return resolve(reply);
        } catch { this.close(); }
        reject(new Error('computer.uia'));
      };
      child.stdin.write(JSON.stringify({ hwnd: win.hwnd, pid: win.pid, ...data }) + '\n');
    });
  }
}

const worker = new Automation();
export const windowsDesktop: Desktop = {
  windows,
  async focus(win, maximize) {
    validWindow(win);
    const api = win32();
    if (api.foreground() !== win.hwnd) api.setForeground(win.hwnd);
    if (api.foreground() !== win.hwnd) throw new Error('computer.notForeground: 前面化できません。computer_windows で対象を確認してください。');
    if (maximize && !api.maximize(win.hwnd)) throw new Error('computer.maximize: 最大化できません。');
  },
  checkForeground(win, item) {
    validWindow(win);
    const expected = item.popup ?? win.hwnd;
    if (win32().foreground() !== expected) {
      throw notForeground();
    }
    return expected;
  },
  async elements(win, signal) {
    return (await worker.request(win, {op: 'list'}, signal)).list ?? [];
  },
  act(win, item, signal, text, mode, expectedForeground) {
    return worker.request(win, {op: text === undefined ? 'click' : 'fill', n: item.n, text, mode, expectedForeground}, signal);
  },
  close: () => worker.close(),
};
