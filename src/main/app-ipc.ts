// アプリ全体の IPC（app: / win:）。持ち主：単位 A。
import { app, BrowserWindow } from 'electron';
import type { CharacterState, OperatingWhere } from '@shared/app';
import { broadcast, handle } from './ipc/handle';
import { setMainMode } from './windows/main-window';
import { openPageWindow } from './settings/windows';

let state: CharacterState = 'on';
let where: OperatingWhere = null;

/** 全体の状態を変える。B（考える・話す）・C（操作）・D（聞く）が呼ぶ */
export function setAppState(next: { state?: CharacterState; where?: OperatingWhere }): void {
  state = next.state ?? state;
  where = next.where === undefined ? where : next.where;
  broadcast('app:state', { state, where });
}

export function registerApp(): void {
  handle('app:info', () => ({ version: app.getVersion(), platform: process.platform, userData: app.getPath('userData') }));
  handle('win:setMainMode', ({ mode }) => setMainMode(mode));
  handle('win:open', ({ page }) => openPageWindow(page));
  handle('win:close', (_req, e) => BrowserWindow.fromWebContents(e.sender)?.close());
}
