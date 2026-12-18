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

/** どの窓でも同じ安全の設定 */
export const secureWebPreferences = (): Electron.WebPreferences => ({
  preload: preloadPath(),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: false, // preload で @shared を束ねて使うため。レンダラーには contextBridge の口だけを出す
});
