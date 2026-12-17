import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { helperEnvironment } from '../../env';
import type { Element, WindowTarget } from '../types';
import { aliasTarget, extraApps, listStartApps, matchApp, normalizeAppName, scanShortcuts, type AppEntry, type KnownApp } from './apps';
import { win32, windowsDesktop } from './index';

// コマンド、パス、URI はモデルから受け取らない。キー入力も既存の窓の前面化も不要。
export const destinations = ['explorer','downloads','documents','desktop','notepad','calculator','settings','display'] as const;
type Destination = typeof destinations[number];

const commands: Record<Destination, [string, string]> = {
  explorer: ['explorer.exe', '/separate,/n'],
  downloads: ['explorer.exe', '/separate,/n,shell:Downloads'],
  documents: ['explorer.exe', '/separate,/n,shell:Personal'],
  desktop: ['explorer.exe', '/separate,/n,shell:Desktop'],
  notepad: ['System32/notepad.exe', ''],
  calculator: ['System32/calc.exe', ''],
  settings: ['explorer.exe', 'ms-settings:'],
  display: ['explorer.exe', 'ms-settings:display'],
};

export function matches(app: Destination, exe: string, cls: string, title: string) {
  if (app === 'notepad') return /^notepad\.exe$/i.test(exe) && cls === 'Notepad' && !/^(メモ帳|Notepad)$/i.test(title);
  if (app === 'calculator' || app === 'settings' || app === 'display') {
    if (!/^(ApplicationFrameWindow|WinUIDesktopWin32WindowClass)$/.test(cls)) return false;
    return app === 'calculator'
      ? /^(CalculatorApp|ApplicationFrameHost)\.exe$/i.test(exe) && /^(電卓|Calculator)$/i.test(title)
      : /^(SystemSettings|ApplicationFrameHost)\.exe$/i.test(exe) && /^(設定|Settings)$/i.test(title);
  }
  if (!/^explorer\.exe$/i.test(exe) || cls !== 'CabinetWClass') return false;
  const folders = { downloads: /^(ダウンロード|Downloads)$/i, documents: /^(ドキュメント|Documents)$/i, desktop: /^(デスクトップ|Desktop)$/i };
  return app === 'explorer' || folders[app].test(title.split(' - ')[0]);
}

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

async function launchDestination(app: Destination, signal: AbortSignal, api: LaunchApi, options: LaunchOptions): Promise<WindowTarget> {
  signal.throwIfAborted();
  // 最小化中・非表示の窓が復帰しても「新しい窓」に数えない。
  const before = new Set(api.topLevelWindows());
  const root = process.env.SystemRoot!;
  const [file, args] = commands[app];
  await api.launch(join(root,file), args, helperEnvironment(), root);
  const until = Date.now() + (options.waitMs ?? 5000);
  do {
    await pause(100, undefined, { signal });
    for (const hwnd of api.topLevelWindows()) {
      // 設定だけは単一の窓でページが切り替わる。
      if (before.has(hwnd) && app !== 'display' && app !== 'settings') continue;
      const w = api.windowInfo(hwnd);
      if (!w.visible || w.cloaked || w.iconic || w.hung || !w.rect || !w.title || !w.pid) continue;
      const exe = basename(api.processPath(w.pid) ?? '');
      if (!matches(app,exe,w.className,w.title)) continue;
      const win = { hwnd, pid: w.pid, title: w.title, app: exe };
      if (app === 'display') {
        const items = await windowsDesktop.elements(win,signal);
        if (!items.some(e => e.automationId?.startsWith('SystemSettings_Display_'))) continue;
      }
      return win;
    }
  } while (Date.now() < until);
  throw new Error('computer.openUnverified');
}

type Candidate =
  | { kind: 'exe'; file: string; args: string }
  | { kind: 'uri'; target: string }
  | { kind: 'aumid'; target: string }
  | { kind: 'shortcut'; target: string };

function aliasMatches(query: string, known: KnownApp | undefined, entries: AppEntry[]) {
  const direct = matchApp(query, entries);
  if (direct) return direct;
  for (const name of known?.names ?? []) {
    const found = matchApp(name, entries);
    if (found) return found;
  }
  return undefined;
}

/** 名前からアプリを探して開く。既知の別名 → 実行ファイル → ショートカット → ストアアプリ → Windows の検索、の順。 */
async function launchApp(query: string, signal: AbortSignal, api: LaunchApi, options: LaunchOptions): Promise<WindowTarget> {
  signal.throwIfAborted();
  const root = process.env.SystemRoot!;
  const env = helperEnvironment();
  const exists = options.exists ?? existsSync;
  const id = aliasTarget(query);
  const known = id ? extraApps.find(a => a.id === id) : undefined;
  const candidates: Candidate[] = [];
  const keyOf = (c: Candidate) => c.kind === 'exe' ? `exe:${c.file}` : `${c.kind}:${c.target}`;
  const add = (candidate: Candidate) => {
    if (!candidates.some(c => keyOf(c) === keyOf(candidate))) candidates.push(candidate);
  };
  if (known?.exe) {
    const file = join(root, known.exe);
    if (exists(file)) add({ kind: 'exe', file, args: known.args ?? '' });
  }
  if (known?.uri) add({ kind: 'uri', target: known.uri });
  const shortcuts = options.shortcuts ?? scanShortcuts();
  const shortcut = aliasMatches(query, known, shortcuts);
  if (shortcut?.kind === 'shortcut') add({ kind: 'shortcut', target: shortcut.path });
  let startApps: AppEntry[] = [];
  try { startApps = await (options.startApps ?? listStartApps)(); } catch { startApps = []; }
  const uwp = aliasMatches(query, known, startApps);
  if (uwp?.kind === 'uwp') add({ kind: 'aumid', target: uwp.appId });
  if (known?.aumid) add({ kind: 'aumid', target: known.aumid });

  const before = new Set(api.topLevelWindows());
  for (const candidate of candidates) {
    signal.throwIfAborted();
    try {
      if (candidate.kind === 'exe') await api.launch(candidate.file, candidate.args, env, root);
      else if (candidate.kind === 'uri') await api.launch(join(root, 'explorer.exe'), candidate.target, env, root);
      else if (candidate.kind === 'aumid') await api.launch(join(root, 'explorer.exe'), `shell:AppsFolder\\${candidate.target}`, env, root);
      else if (api.shellOpen) await api.shellOpen(candidate.target);
      else await api.launch(join(root, 'explorer.exe'), `"${candidate.target}"`, env, root);
    } catch { continue; }
    const win = await waitForNewWindow(api, before, signal, options.waitMs ?? 4000);
    if (win) return win;
  }
  // 名前から実行ファイルや ID が決まらないアプリも、Windows の検索（スタートメニューの検索）から開く。
  const search = options.search ?? ((q: string, s: AbortSignal, a: LaunchApi) => startMenuSearch(q, s, a, options.searchWaitMs ?? 8000));
  const found = await search(query, signal, api);
  if (found) return found;
  // 新しい窓が出なかっただけなら、既に開いている同じアプリの窓を返す。
  const existing = findExisting(api, query, known);
  if (existing) return existing;
  throw new Error('computer.openUnverified');
}

function findExisting(api: LaunchApi, query: string, known?: KnownApp): WindowTarget | undefined {
  const names = [query, ...(known?.names ?? [])].map(normalizeAppName).filter(n => n.length >= 2);
  const exeNames = known?.exe ? [basename(known.exe).replace(/\.exe$/i, '').toLowerCase()] : [];
  for (const hwnd of api.topLevelWindows()) {
    const win = usable(api, hwnd);
    if (!win) continue;
    const title = normalizeAppName(win.title);
    const base = win.app.replace(/\.exe$/i, '').toLowerCase();
    if (names.some(n => title.includes(n)) || (base && exeNames.includes(base))) return win;
  }
  return undefined;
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

export function isSearchUi(api: LaunchApi, hwnd?: number) {
  const check = (h: number) => {
    if (!h) return false;
    const w = api.windowInfo(h);
    if (!w.visible) return false;
    const exe = basename(api.processPath(w.pid) ?? '');
    return /^(?:SearchHost|SearchApp|StartMenuExperienceHost)\.exe$/i.test(exe)
      || (w.className === 'Windows.UI.Core.CoreWindow' && /^(?:検索|Search)$/i.test(w.title));
  };
  if (hwnd && check(hwnd)) return true;
  return api.topLevelWindows().some(check);
}

/** スタートメニューの検索を開いてアプリ名を打ち、Enter で起動する。検索の窓を確かめてからでなければ打たない。 */
export async function startMenuSearch(query: string, signal: AbortSignal, api: LaunchApi, waitMs = 8000): Promise<WindowTarget | undefined> {
  if (!api.sendInput) return undefined;
  signal.throwIfAborted();
  const before = new Set(api.topLevelWindows());
  api.sendInput([key(0x5B), key(0x53), key(0x53, true), key(0x5B, true)]); // Win+S
  const searchUntil = Date.now() + 1500;
  while (!isSearchUi(api, api.foreground?.())) {
    if (Date.now() >= searchUntil) return undefined;
    await pause(100, undefined, { signal });
  }
  api.sendInput(unicodeKeys(query));
  await pause(700, undefined, { signal });
  api.sendInput([key(0x0D), key(0x0D, true)]);
  return waitForNewWindow(api, before, signal, waitMs);
}

export async function launch(app: string, signal: AbortSignal, options: LaunchOptions = {}): Promise<WindowTarget> {
  const api = options.api ?? win32();
  const id = aliasTarget(app);
  if (id && (destinations as readonly string[]).includes(id)) {
    return launchDestination(id as Destination, signal, api, options);
  }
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
  const win = await launch('calculator',signal);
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
