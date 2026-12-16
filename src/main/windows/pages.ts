// 窓に HTML を読ませる手助け。dev は Vite のサーバー、build は out/renderer のファイル。
import { BrowserWindow } from 'electron';
import { join } from 'node:path';

export type PageName = 'main' | 'content' | 'settings' | 'onboarding' | 'overlay' | 'voice';

export const preloadPath = (): string => join(__dirname, '../preload/index.js');

export function loadPage(win: BrowserWindow, page: PageName, query: Record<string, string> = {}): Promise<void> {
  const qs = new URLSearchParams(query).toString();
  const dev = process.env['ELECTRON_RENDERER_URL'];
  if (dev) return win.loadURL(`${dev}/${page}.html${qs ? `?${qs}` : ''}`);
  return win.loadFile(join(__dirname, `../renderer/${page}.html`), { search: qs });
}

/** どの窓でも同じ安全の設定 */
export const secureWebPreferences = (): Electron.WebPreferences => ({
  preload: preloadPath(),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: false, // preload で @shared を束ねて使うため。レンダラーには contextBridge の口だけを出す
});
