import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import koffi from 'koffi';
import { helperEnvironment } from '../../env';
import { isPreviewNativeWindow } from '../../../content/preview-window-registry';
import type { ActionResult, Desktop, Element, WindowTarget } from '../types';
import { createWin32 } from './win32.cjs';
import script from './win32-uia.ps1?raw';

/** UI Automation の頼み 1 回の上限。Pleiad の desktop/chrome-os/win32-uia.cjs の DEFAULT_TIMEOUT_MS と同じ */
const UIA_TIMEOUT_MS = 20_000;

let native: ReturnType<typeof createWin32> | undefined;
export const win32 = () => native ??= createWin32(koffi);

export function validWindow(target: WindowTarget, refreshTitle = false) {
  const w = win32().windowInfo(target.hwnd);
  if (target.pid !== w.pid || (!refreshTitle && w.title !== target.title) ||
    !w.visible || w.iconic || w.hung || w.cloaked || !w.rect) throw new Error('computer.windowChanged');
  if (w.pid === process.pid && !isPreviewNativeWindow(target.hwnd)) throw new Error('computer.windowChanged');
  // タブで題だけ変わった窓は、要素を取り直すときに限って新しい題を覚える。
  if (refreshTitle) target.title = w.title;
  return w.rect;
}

function windows(): WindowTarget[] {
  const api = win32();
  return api.topLevelWindows().flatMap(hwnd => {
    const w = api.windowInfo(hwnd);
    if (!w.visible || w.cloaked || w.hung || w.iconic || !w.title || !w.pid ||
      (w.pid === process.pid && !isPreviewNativeWindow(hwnd)) ||
      !w.rect || ['Progman','WorkerW','Shell_TrayWnd'].includes(w.className)) return [];
    // 人が使うブラウザーを UIA や実マウスで操作しない。Web は専用のセッションだけにする。
    const exe = api.processPath(w.pid);
    if (exe && /[\\/](?:chrome|msedge|firefox|opera|brave|vivaldi|arc)\.exe$/i.test(exe)) return [];
    return [{ hwnd, pid: w.pid, title: w.title, rect: w.rect, app: exe ? basename(exe) : undefined }];
  });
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

  request(win: WindowTarget, data: { op: string; [key: string]: unknown }, signal: AbortSignal) {
    signal.throwIfAborted();
    if (this.pending) throw new Error('computer.busy');
    validWindow(win, data.op === 'list');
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

function ownedBy(api: ReturnType<typeof win32>, hwnd: number, owner: number) {
  const seen = new Set<number>();
  for (let current = hwnd; current && !seen.has(current);) {
    if (current === owner) return true;
    seen.add(current);
    current = api.ownerOf?.(current) ?? 0;
  }
  return false;
}

function usableReceiver(info: ReturnType<ReturnType<typeof win32>['windowInfo']>) {
  return info?.visible && !info.hung && !info.cloaked && !info.iconic && info.enabled !== false;
}

async function receiverWindow(win: WindowTarget): Promise<WindowTarget | null> {
  try {
    const api = win32();
    const target = api.windowInfo(win.hwnd);
    if (target.pid !== win.pid || !target.visible || target.hung || target.cloaked) return null;
    const foreground = api.foreground();
    if (!foreground) return null;
    const hwnd = api.rootOf(foreground) || foreground;
    if (hwnd !== win.hwnd && !ownedBy(api, hwnd, win.hwnd)) return null;
    const info = api.windowInfo(hwnd);
    if (!usableReceiver(info)) return null;
    return { hwnd, pid: info.pid, title: info.title, ...(win.app ? { app: win.app } : {}), ...(info.rect ? { rect: info.rect } : {}) };
  } catch { return null; }
}

export const windowsDesktop: Desktop = {
  windows,
  async elements(win, signal) {
    return (await worker.request(win, {op: 'list'}, signal)).list ?? [];
  },
  act(win, item, signal, text, mode) {
    return worker.request(win, {op: text === undefined ? 'click' : 'fill', n: item.n, text, mode}, signal);
  },
  async isForegroundWindow(win) {
    return await receiverWindow(win) !== null;
  },
  keyboardReceiver: receiverWindow,
  async activateWindow(win, signal) {
    signal?.throwIfAborted();
    try {
      const api = win32();
      const info = api.windowInfo(win.hwnd);
      if (info.pid !== win.pid || !info.visible || info.hung || info.cloaked) return false;
      let hwnd = win.hwnd;
      const popup = api.lastActivePopup?.(win.hwnd) ?? 0;
      if (popup && popup !== win.hwnd && ownedBy(api, popup, win.hwnd)) {
        const popupInfo = api.windowInfo(popup);
        if (usableReceiver(popupInfo)) hwnd = popup;
      }
      if (!api.activate(hwnd)) return false;
      await new Promise(resolve => setImmediate(resolve));
      return await receiverWindow(win) !== null;
    } catch { return false; }
  },
  close: () => worker.close(),
};
