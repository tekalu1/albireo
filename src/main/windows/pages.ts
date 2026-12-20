// 窓に HTML を読ませる手助け。dev は Vite のサーバー、build は out/renderer のファイル。
import { BrowserWindow } from 'electron';
import { join } from 'node:path';
import { APP_ORIGIN } from '../content/origin';

export type PageName = 'main' | 'settings' | 'onboarding' | 'overlay' | 'voice' | 'notes';

export const preloadPath = (): string => join(__dirname, '../preload/index.js');

export function loadPage(win: BrowserWindow, page: PageName, query: Record<string, string> = {}): Promise<void> {
  const qs = new URLSearchParams(query).toString();
  const dev = process.env['ELECTRON_RENDERER_URL'];
  if (dev) return win.loadURL(`${dev}/${page}.html${qs ? `?${qs}` : ''}`);
  // 主の窓は、Pleiad のプレビューの窓・ページと同じ http の origin で読む（コメントの下書きを BroadcastChannel で写し合うため。
  // file:// では origin が "null" になり、Pleiad の写しの origin の確かめが通らない。src/main/content/pleiad-host.ts が配る）
  if (page === 'main') return win.loadURL(`${APP_ORIGIN}/${page}.html${qs ? `?${qs}` : ''}`);
  return win.loadFile(join(__dirname, `../renderer/${page}.html`), { search: qs });
}

/** 読み込みに失敗したら、少し置いてやり直す間隔（ms）と回数。dev のサーバーがまだ立ち上がっていない等の一時的な失敗から戻す */
const LOAD_RETRY_DELAY_MS = 300; // wait: 読み込みの一時的な失敗をやり直す間隔
const LOAD_RETRY_LIMIT = 3;

/**
 * 画面を読み込む。失敗したら少し置いてやり直し、それでも読めなければ最後の理由で失敗する。
 * 失敗を拾わないと ready-to-show が来ず、窓が隠れたままになる（星も設定の窓も出ない）。
 */
export async function loadPageWithRetry(win: BrowserWindow, page: PageName, query: Record<string, string> = {}): Promise<void> {
  let lastError: unknown;
  for (let i = 0; i < LOAD_RETRY_LIMIT; i++) {
    if (win.isDestroyed()) return;
    try {
      await loadPage(win, page, query);
      return;
    } catch (error) {
      lastError = error;
      if (win.isDestroyed()) return;
      if (i + 1 < LOAD_RETRY_LIMIT) await new Promise<void>((resolve) => { setTimeout(resolve, LOAD_RETRY_DELAY_MS); });
    }
  }
  throw lastError;
}

/** どの窓でも同じ安全の設定 */
export const secureWebPreferences = (): Electron.WebPreferences => ({
  preload: preloadPath(),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: false, // preload で @shared を束ねて使うため。レンダラーには contextBridge の口だけを出す
});
