// アプリ全体の IPC（app: / win:）。持ち主：単位 A。
import { app, BrowserWindow } from 'electron';
import type { CharacterState, OperatingWhere } from '@shared/app';
import { broadcast, handle } from './ipc/handle';
import { reportOrbRect, setMainHit, setMainMode } from './windows/main-window';
import { openPageWindow } from './settings/windows';

let state: CharacterState = 'on';
let where: OperatingWhere = null;
let off = false;

/** 全体の状態を変える。B（考える・話す）・C（操作）・D（聞く）が呼ぶ。OFF の間は off のまま流す */
export function setAppState(next: { state?: CharacterState; where?: OperatingWhere }): void {
  state = next.state ?? state;
  where = next.where === undefined ? where : next.where;
  broadcast('app:state', off ? { state: 'off', where: null } : { state, where });
}

/** いまの状態（OFF なら off） */
export const getAppState = (): { state: CharacterState; where: OperatingWhere; off: boolean } => ({ state: off ? 'off' : state, where, off });

export function registerApp(): void {
  handle('app:info', () => ({ version: app.getVersion(), platform: process.platform, userData: app.getPath('userData') }));
  handle('win:setMainMode', ({ mode }) => setMainMode(mode));
  handle('win:open', ({ page }) => openPageWindow(page));
  handle('win:close', (_req, e) => BrowserWindow.fromWebContents(e.sender)?.close());
  handle('win:hit', ({ on }) => setMainHit(on));
  handle('win:orbRect', (r) => reportOrbRect(r));
  handle('app:setOff', ({ off: o }) => {
    off = o;
    if (!o) { state = 'on'; where = null; }
    setAppState({});
  });
}
