import { basename, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { helperEnvironment } from '../../env';
import type { Element, WindowTarget } from '../types';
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

export async function launch(app: Destination, signal: AbortSignal): Promise<WindowTarget> {
  signal.throwIfAborted();
  const api = win32();
  // 最小化中・非表示の窓が復帰しても「新しい窓」に数えない。
  const before = new Set(api.topLevelWindows());
  const root = process.env.SystemRoot!;
  const [file, args] = commands[app];
  await api.launch(join(root,file), args, helperEnvironment(), root);
  const until = Date.now() + 5000;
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
