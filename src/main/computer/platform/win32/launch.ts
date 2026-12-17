import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { helperEnvironment } from '../../env';
import type { Element, WindowTarget } from '../types';
import { listStartApps, matchApp, normalizeAppName, scanShortcuts, type AppEntry } from './apps';
import { win32, windowsDesktop } from './index';

// computer_open の汎用の起動。特定のアプリ名の一覧には頼らず、受け取った文字列を
// パス（ファイルの関連付け）・URL/URI・コマンド（Start-Process）・名前（スタートメニューの
// ショートカット、ストアアプリ、Start-Process、Windows の検索）として OS の手段で開く。

export interface LaunchApi {
  launch(exe: string, args: string, env: NodeJS.ProcessEnv, cwd: string): Promise<void>;
  shellOpen?(file: string): Promise<void>;
  topLevelWindows(): number[];
  windowInfo(hwnd: number): {
    pid: number; title: string; className: string; visible: boolean; iconic: boolean; cloaked: boolean; hung: boolean; rect: unknown;
  };
  processPath(pid: number): string | null;
  foreground?(): number;
  sendInput?(inputs: unknown[]): { sent: number; error: number };
}

export interface LaunchOptions {
  api?: LaunchApi;
  waitMs?: number;
  searchWaitMs?: number;
  shortcuts?: AppEntry[];
  startApps?: () => Promise<AppEntry[]>;
  search?: (query: string, signal: AbortSignal, api: LaunchApi) => Promise<WindowTarget | undefined>;
  exists?: (path: string) => boolean;
}

// シェルや検索 UI の窓は「アプリが開いた窓」に数えない。
const shellClasses = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Windows.UI.Core.CoreWindow', 'Xaml_WindowedPopupClass',
  'ForegroundStaging', 'Shell_InputSwitchTopLevelWindow', 'MultitaskingWindowClass', 'TaskListThumbnailWnd']);
const shellExes = /^(?:SearchHost|SearchApp|StartMenuExperienceHost|ShellExperienceHost|TextInputHost|LockApp|ShellHost|Widgets|WidgetService)\.exe$/i;

function usable(api: LaunchApi, hwnd: number, before?: Set<number>) {
  if (before?.has(hwnd)) return undefined;
  const w = api.windowInfo(hwnd);
  if (!w.visible || w.cloaked || w.iconic || w.hung || !w.rect || !w.title || !w.pid || w.pid === process.pid) return undefined;
  if (shellClasses.has(w.className)) return undefined;
  const exe = basename(api.processPath(w.pid) ?? '');
  if (exe && shellExes.test(exe)) return undefined;
  return { hwnd, pid: w.pid, title: w.title, app: exe };
}

async function waitForNewWindow(api: LaunchApi, before: Set<number>, signal: AbortSignal, waitMs: number) {
  const until = Date.now() + waitMs;
  for (;;) {
    signal.throwIfAborted();
    for (const hwnd of api.topLevelWindows()) {
      const win = usable(api, hwnd, before);
      if (win) return win;
    }
    if (Date.now() >= until) return undefined;
    await pause(Math.min(100, Math.max(1, until - Date.now())), undefined, { signal });
  }
}

const psQuote = (value: string) => "'" + value.replace(/'/g, "''") + "'";

/** PowerShell の Start-Process でファイル・コマンド・パスを開く。コマンドは EncodedCommand で安全に渡す。 */
function startProcess(api: LaunchApi, root: string, file: string, args: string) {
  const script = `Start-Process -FilePath ${psQuote(file)}` + (args ? ` -ArgumentList ${psQuote(args)}` : '');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const exe = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return api.launch(exe, `-NoLogo -NoProfile -NonInteractive -EncodedCommand ${encoded}`, helperEnvironment(), root);
}

/** コマンド行を実行ファイルと引数に分ける。引用符で囲んだパスにも対応する。 */
export function splitCommand(target: string) {
  const quoted = /^"([^"]+)"\s*(.*)$/.exec(target);
  if (quoted) return { file: quoted[1], args: quoted[2].trim() };
  const first = /^(\S+)\s*(.*)$/.exec(target);
  return { file: first?.[1] ?? target, args: first?.[2]?.trim() ?? '' };
}

/** パス・URL/URI・コマンド（引数つき、実行ファイル名、拡張子つき）か。空白を含むだけのアプリ名と区別する。 */
export function looksLikeCommand(target: string, exists: (path: string) => boolean) {
  if (exists(target)) return true;
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return true;
  if (/^[a-z]:/i.test(target) || /[\\/]/.test(target) || /^[.~]/.test(target)) return true;
  if (/\.(?:exe|bat|cmd|com|msi|ps1|lnk|url|appref-ms)$/i.test(target)) return true;
  return /\s/.test(target) && /^(?:"|.*\.(?:exe|bat|cmd|com|msi|ps1)\b)/i.test(target);
}

function findExisting(api: LaunchApi, query: string): WindowTarget | undefined {
  const name = normalizeAppName(query);
  if (name.length < 2) return undefined;
  for (const hwnd of api.topLevelWindows()) {
    const win = usable(api, hwnd);
    if (!win) continue;
    const title = normalizeAppName(win.title);
    const base = win.app.replace(/\.exe$/i, '').toLowerCase();
    if (title.includes(name) || (base.length >= 2 && (name === base || name.includes(base) ||
      (name.length >= 3 && base.startsWith(name))))) return win;
  }
  return undefined;
}

/** 実行ファイル名（mspaint・explorer・calc など）なら、固定の一覧に頼らず OS の実行ファイルから確かめる。 */
export function resolveExeName(target: string, root: string, exists: (path: string) => boolean) {
  if (!/^[a-z0-9_.-]+$/i.test(target)) return false;
  const stem = target.replace(/\.exe$/i, '');
  return exists(join(root, 'System32', stem + '.exe')) || exists(join(root, stem + '.exe'));
}

async function launchApp(query: string, signal: AbortSignal, api: LaunchApi, options: LaunchOptions): Promise<WindowTarget> {
  signal.throwIfAborted();
  const target = query.trim().replace(/^"(.*)"$/, '$1').trim();
  if (!target) throw new Error('computer.openUnverified');
  const root = process.env.SystemRoot!;
  const env = helperEnvironment();
  const exists = options.exists ?? existsSync;
  const waitMs = options.waitMs ?? 6000;
  const before = new Set(api.topLevelWindows());
  const tryLaunch = async (run: () => Promise<void>, wait = waitMs) => {
    try { await run(); } catch { return undefined; }
    return waitForNewWindow(api, before, signal, wait);
  };
  const openShell = async (file: string) => {
    if (api.shellOpen) await api.shellOpen(file);
    else await api.launch(join(root, 'explorer.exe'), `"${file}"`, env, root);
  };

  // 1. 既存のファイル・フォルダーのパスは、ファイルの関連付けで開く。
  const isPath = exists(target);
  if (isPath) {
    const win = await tryLaunch(() => openShell(target));
    if (win) return win;
  }
  // 2. URL/URI はシェルに任せ、コマンドや実行ファイル名は Start-Process で開く。
  //    ここで決まったパス・URI・実行ファイル名・コマンドは、検索窓に打ち込まずに終える（Bing 検索を開かない）。
  const uri = /^[a-z][a-z0-9+.-]*:/i.test(target);
  const exeName = !uri && resolveExeName(target, root, exists);
  const command = looksLikeCommand(target, exists) || exeName;
  if (command) {
    const win = await tryLaunch(async () => {
      if (uri) await openShell(target);
      else {
        const { file, args } = splitCommand(target);
        if (!args && exists(file)) await openShell(file);
        else await startProcess(api, root, file, args);
      }
    });
    if (win) return win;
    const existing = findExisting(api, target);
    if (existing) return existing;
    throw new Error('computer.openUnverified');
  }

  // 3. 単なる名前は、スタートメニューのショートカット → ストアアプリ → Start-Process → Windows の検索。
  const shortcuts = options.shortcuts ?? scanShortcuts();
  const shortcut = matchApp(target, shortcuts);
  if (shortcut?.kind === 'shortcut') {
    const win = await tryLaunch(() => openShell(shortcut.path));
    if (win) return win;
  }
  let startApps: AppEntry[] = [];
  try { startApps = await (options.startApps ?? listStartApps)(); } catch { startApps = []; }
  const uwp = matchApp(target, startApps);
  if (uwp?.kind === 'uwp') {
    const win = await tryLaunch(() => api.launch(join(root, 'explorer.exe'), `shell:AppsFolder\\${uwp.appId}`, env, root));
    if (win) return win;
  }
  {
    const quick = Math.min(waitMs, 1500);
    const direct = await tryLaunch(() => startProcess(api, root, target, ''), quick);
    if (direct) return direct;
  }
  // 打鍵の要らない手段で窓を確かめられなかったときだけ、最後の手段として検索窓を使う。
  const existingBeforeSearch = findExisting(api, target);
  if (existingBeforeSearch) return existingBeforeSearch;
  const search = options.search ?? ((q: string, s: AbortSignal, a: LaunchApi) => startMenuSearch(q, s, a, options.searchWaitMs ?? 8000));
  const found = await search(target, signal, api);
  if (found) return found;
  const existing = findExisting(api, target);
  if (existing) return existing;
  throw new Error('computer.openUnverified');
}

const key = (vk: number, up = false) => ({ type: 1, ki: { wVk: vk, wScan: 0, dwFlags: up ? 2 : 0, time: 0, dwExtraInfo: 0 } });
const unicodeKeys = (text: string) => {
  const inputs: unknown[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    inputs.push({ type: 1, ki: { wVk: 0, wScan: code, dwFlags: 4, time: 0, dwExtraInfo: 0 } });
    inputs.push({ type: 1, ki: { wVk: 0, wScan: code, dwFlags: 6, time: 0, dwExtraInfo: 0 } });
  }
  return inputs;
};

export function isOwnWindow(api: LaunchApi, hwnd?: number) {
  if (!hwnd) return false;
  const w = api.windowInfo(hwnd);
  return w.pid === process.pid;
}

/** 前面の窓が Windows の検索窓そのものか。別の窓（Albireo 自身を含む）の上に検索窓が残っていても真にしない。 */
export function isSearchUi(api: LaunchApi, hwnd?: number) {
  if (!hwnd || isOwnWindow(api, hwnd)) return false;
  const w = api.windowInfo(hwnd);
  if (!w.visible) return false;
  const exe = basename(api.processPath(w.pid) ?? '');
  return /^(?:SearchHost|SearchApp|StartMenuExperienceHost)\.exe$/i.test(exe)
    || (w.className === 'Windows.UI.Core.CoreWindow' && /^(?:検索|Search)$/i.test(w.title));
}

/** 検索窓を閉じる（Esc）。前面が検索窓のときだけ送る。 */
function closeSearch(api: LaunchApi) {
  if (isSearchUi(api, api.foreground?.())) api.sendInput?.([key(0x1B), key(0x1B, true)]);
}

/** スタートメニューの検索を開いてアプリ名を打ち、Enter で起動する。検索の窓に焦点があることを毎回確かめてから打つ。 */
export async function startMenuSearch(query: string, signal: AbortSignal, api: LaunchApi, waitMs = 8000): Promise<WindowTarget | undefined> {
  if (!api.sendInput) return undefined;
  signal.throwIfAborted();
  const before = new Set(api.topLevelWindows());
  api.sendInput([key(0x5B), key(0x53), key(0x53, true), key(0x5B, true)]); // Win+S
  const searchUntil = Date.now() + 1500;
  while (!isSearchUi(api, api.foreground?.())) {
    if (Date.now() >= searchUntil) return undefined;
    await pause(50, undefined, { signal });
  }
  // 検索の窓が前面に出ても、入力欄が焦点を受けるまで少し待つ（最初の文字が欠けるのを防ぐ）。
  await pause(300, undefined, { signal });
  if (!isSearchUi(api, api.foreground?.())) { closeSearch(api); return undefined; }
  api.sendInput(unicodeKeys(query));
  await pause(700, undefined, { signal });
  if (!isSearchUi(api, api.foreground?.())) { closeSearch(api); return undefined; }
  api.sendInput([key(0x0D), key(0x0D, true)]);
  try {
    const win = await waitForNewWindow(api, before, signal, waitMs);
    if (!win) closeSearch(api);
    return win;
  } catch (error) {
    closeSearch(api);
    throw error;
  }
}

export async function launch(app: string, signal: AbortSignal, options: LaunchOptions = {}): Promise<WindowTarget> {
  const api = options.api ?? win32();
  return launchApp(app, signal, api, options);
}

const operators: Record<string,string> = {
  '+':'plus', '-':'minus', '*':'multiply', '×':'multiply', 'x':'multiply', '/':'divide', '÷':'divide',
};

export function buttons(expression: string) {
  const text = expression.normalize('NFKC').replace(/\s+/g,'').toLowerCase();
  if (!/^\d{1,12}[-+×*x÷/]\d{1,12}$/.test(text)) throw new Error('computer.expression');
  return [...Array.from(text,c => (operators[c] ?? 'num'+c) + 'Button'), 'equalButton'];
}

// 電卓のボタンは一度だけ列挙し、言語に依存しない UIA の識別子で選ぶ。答えは表示欄から読む。
export async function calculate(expression: string, signal: AbortSignal, mark: (item: Element) => void) {
  const ids = buttons(expression);
  const win = await launch('calc.exe', signal);
  for (let i = 0; i < 10; i++) {
    const items = await windowsDesktop.elements(win,signal);
    const keys = ids.map(id => items.find(e => e.actionable && e.automationId === id));
    if (keys.every(key => !!key)) {
      for (const key of keys) {
        signal.throwIfAborted();
        mark(key);
        await windowsDesktop.act(win,key,signal);
      }
      await pause(120,undefined,{signal});
      const after = await windowsDesktop.elements(win,signal);
      const display = after.find(e => e.automationId === 'CalculatorResults')?.name;
      if (!display) break;
      return { win, display };
    }
    await pause(120,undefined,{signal});
  }
  throw new Error('computer.calculationUnverified');
}
