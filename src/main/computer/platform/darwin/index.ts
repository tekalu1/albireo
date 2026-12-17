// macOS の Desktop（Albireo の Desktop の型に合わせる薄いアダプター）。
// 窓の一覧・要素の一覧・直接の操作は、Pleiad から持ってきた macOS のヘルパー（desktop/computer/mac/）に
// 追加した AX の操作（windows・axElements・axAct）へ頼む。窓の番号 hwnd は CGWindowID。
import { app, screen, shell } from 'electron';
import type { ActionResult, Desktop, Element, WindowTarget } from '../types';
import { loadMac } from './mac.cjs';
import { callSync } from './mac-helper.cjs';

export type MacPermission = 'accessibility' | 'screen-recording';
export type PermissionState = 'unknown' | 'denied' | 'granted' | 'restart-required';

const SELF_BUNDLE_ID = 'dev.albireo.desktop';

export interface RawMacWindow { id: number; pid: number; title: string; app?: string; bundleId?: string }
export interface MacHelper {
  call(op: string, args?: object, options?: { signal?: AbortSignal; timeout?: number }): Promise<Record<string, unknown>>;
  prompt?(which: string): Promise<void> | void;
  stop(): void;
}
export interface MacBackend {
  command: string;
  helper: MacHelper;
  callSync(op: string, args?: object): Record<string, unknown>;
  selfPid: number;
  selfBundleId?: string;
  /** loadMac の結果そのもの（Pleiad の desktop/computer/service.cjs の backend に渡す） */
  raw?: unknown;
  dispose(): void;
}

// 人が使うブラウザーを AX や実マウスで操作しない。Web は専用のセッションだけにする（Windows と同じ方針）。
const BROWSER_BUNDLES = new Set([
  'com.google.Chrome', 'com.google.Chrome.canary', 'com.microsoft.edgemac', 'org.mozilla.firefox',
  'com.operasoftware.Opera', 'com.brave.Browser', 'com.vivaldi.Vivaldi', 'company.thebrowser.Browser',
  'com.apple.Safari', 'com.apple.SafariTechnologyPreview', 'com.kagi.kagimacOS',
]);
const BROWSER_NAMES = /^(google chrome|chrome|microsoft edge|firefox|opera|brave browser|brave|vivaldi|arc|safari|safari technology preview|orion)$/i;
const isBrowser = (w: RawMacWindow) =>
  (w.bundleId ? BROWSER_BUNDLES.has(w.bundleId) : false) || BROWSER_NAMES.test(w.app ?? '');

/** ヘルパーのエラー（ComputerError）を、operations がそのまま返せる computer.* のエラーにする */
export function macError(error: unknown, helper?: MacHelper): Error {
  if (error instanceof Error && /^computer\.\w+$/.test(error.message)) return error;
  const e = (error ?? {}) as { code?: string; permission?: string; message?: string };
  switch (e.code) {
    case 'permission': {
      // 非同期の道（withPermissionPrompt）は既に OS への確認とペインを開いている。同期の道（windows）はここで頼む。
      if (helper?.prompt) {
        try { void Promise.resolve(helper.prompt(e.permission === 'screen' ? 'screen' : 'accessibility')).catch(() => {}); } catch { /* 開けなくても失敗は伝える */ }
      }
      return new Error('computer.permission');
    }
    case 'stopped': return new Error('computer.stopped');
    case 'not_found': return new Error('computer.windowChanged');
    case 'outside': return new Error('computer.bounds');
    case 'secure_input': return new Error('computer.secureInput');
    case 'timeout': return new Error('computer.timeout');
    case 'system_key': return new Error('computer.systemKey');
    case 'unsupported': return new Error('computer.platform');
    default: return new Error('computer.uia');
  }
}

function defaultLoad(): MacBackend {
  const load = loadMac as unknown as (options: Record<string, unknown>) => { command: string; helper: MacHelper; dispose(): void };
  const mac = load({
    screen,
    openExternal: (url: string) => shell.openExternal(url),
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    platform: process.platform,
    selfPid: process.pid,
    selfExe: process.execPath,
    projectRoot: app.isPackaged ? null : app.getAppPath(),
  });
  const selfBundleId = app.isPackaged ? SELF_BUNDLE_ID : 'com.github.Electron';
  return {
    command: mac.command,
    helper: mac.helper,
    callSync: (op, args) => callSync({ command: mac.command, op, data: args }) as Record<string, unknown>,
    selfPid: process.pid,
    selfBundleId,
    raw: mac,
    dispose: () => mac.dispose(),
  };
}

let backend: MacBackend | undefined;
let loadFailed = false;

/** 同じヘルパーの接続を Desktop と撮影・マウスの間で共有する */
export function macBackend(load: () => MacBackend = defaultLoad): MacBackend {
  if (backend) return backend;
  if (loadFailed) throw new Error('computer.platform');
  try {
    backend = load();
    return backend;
  } catch (error) {
    loadFailed = true;
    if ((error as { reason?: string })?.reason === 'native') console.warn('computer.helperMissing');
    throw new Error('computer.platform');
  }
}

export function resetMacBackend() {
  const current = backend;
  backend = undefined;
  loadFailed = false;
  try { current?.dispose(); } catch { /* 終了時 */ }
}

function toElement(item: Record<string, any>): Element {
  const rect = item.rect ?? {};
  return {
    n: Number(item.n),
    role: String(item.role ?? ''),
    name: String(item.name ?? ''),
    rect: { x: Number(rect.x ?? 0), y: Number(rect.y ?? 0), w: Number(rect.w ?? 0), h: Number(rect.h ?? 0) },
    actionable: !!item.actionable,
    fillable: !!item.fillable,
    ...(item.expanded !== undefined ? { expanded: !!item.expanded } : {}),
    ...(item.empty !== undefined ? { empty: !!item.empty } : {}),
  };
}

export interface MacDesktopDeps {
  load?: () => MacBackend;
}

/** Desktop の実装を作る（試験では偽のヘルパーを load に渡す） */
export function createMacDesktop({ load = defaultLoad }: MacDesktopDeps = {}): Desktop {
  let injected: MacBackend | undefined;
  const get = () => {
    if (load !== defaultLoad) {
      // 注入した偽のヘルパーは 1 つの Desktop の中だけで使う
      if (!injected) injected = load();
      return injected;
    }
    return macBackend();
  };
  return {
    windows(): WindowTarget[] {
      const b = get();
      let data: Record<string, unknown>;
      try {
        data = b.callSync('windows', { excludePid: b.selfPid, ...(b.selfBundleId ? { excludeBundleId: b.selfBundleId } : {}) });
      } catch (error) { throw macError(error, b.helper); }
      const list = (data?.windows as RawMacWindow[] | undefined) ?? [];
      return list
        .filter(w => w.pid !== b.selfPid && w.title && !isBrowser(w))
        .map(w => ({ hwnd: w.id, pid: w.pid, title: w.title, ...(w.app ? { app: w.app } : {}) }));
    },
    async elements(win, signal) {
      const b = get();
      try {
        const data = await b.helper.call('axElements', { id: win.hwnd, pid: win.pid }, { signal });
        return ((data?.list as Record<string, any>[] | undefined) ?? []).map(toElement);
      } catch (error) { throw macError(error); }
    },
    async act(win, item, signal, text, mode) {
      const b = get();
      try {
        const args = text === undefined
          ? { id: win.hwnd, pid: win.pid, n: item.n, op: 'click' }
          : { id: win.hwnd, pid: win.pid, n: item.n, op: 'fill', text, ...(mode ? { mode } : {}) };
        return (await b.helper.call('axAct', args, { signal })) as ActionResult;
      } catch (error) { throw macError(error); }
    },
    close() {
      const current = injected ?? backend;
      injected = undefined;
      if (load === defaultLoad) resetMacBackend();
      else { try { current?.dispose(); } catch { /* 終了時 */ } }
    },
  };
}

export const mac: Desktop = createMacDesktop();
