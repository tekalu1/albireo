// レンダラーへ出す口。汎用の invoke / on だけ（チャンネルの頭で絞る）。単位ごとに直さない。
import { contextBridge, ipcRenderer } from 'electron';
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
};

contextBridge.exposeInMainWorld('albireo', bridge);
