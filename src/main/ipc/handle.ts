// IPC の型付きの手助け。各単位は自分の register 関数の中でこれだけを使う。
import { BrowserWindow, ipcMain } from 'electron';
import type { EventChannel, InvokeChannel, InvokeReq, InvokeRes, IpcEventMap } from '@shared/ipc';

/** レンダラーからの invoke を受ける */
export function handle<C extends InvokeChannel>(
  channel: C,
  fn: (req: InvokeReq<C>, e: Electron.IpcMainInvokeEvent) => Promise<InvokeRes<C>> | InvokeRes<C>,
): void {
  ipcMain.handle(channel, (e, req) => fn(req as InvokeReq<C>, e));
}

/** 全部の窓へ流す（キャラの状態・返事の流れなど） */
export function broadcast<C extends EventChannel>(channel: C, payload: IpcEventMap[C]): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, payload);
}

/** 1 つの窓へだけ流す */
export function sendTo<C extends EventChannel>(win: BrowserWindow, channel: C, payload: IpcEventMap[C]): void {
  if (!win.isDestroyed()) win.webContents.send(channel, payload);
}
