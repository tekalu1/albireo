// レンダラーへ出す口。汎用の invoke / on だけ（チャンネルの頭で絞る）。単位ごとに直さない。
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { isAllowedChannel, type AlbireoBridge } from '@shared/ipc';

const bridge: AlbireoBridge = {
  invoke(channel, req) {
    if (!isAllowedChannel(channel)) return Promise.reject(new Error(`channel not allowed: ${channel}`));
    return ipcRenderer.invoke(channel, req);
  },
  on(channel, cb) {
    if (!isAllowedChannel(channel)) throw new Error(`channel not allowed: ${channel}`);
    const fn = (_e: Electron.IpcRendererEvent, payload: any) => cb(payload);
    ipcRenderer.on(channel, fn);
    return () => { ipcRenderer.off(channel, fn); };
  },
  platform: process.platform as AlbireoBridge['platform'],
  // ドロップされた File のパス（Electron 32 で File.path が消えたため webUtils から取る）
  pathForFile(file) {
    try { return webUtils.getPathForFile(file); } catch { return ''; }
  },
};

contextBridge.exposeInMainWorld('albireo', bridge);
