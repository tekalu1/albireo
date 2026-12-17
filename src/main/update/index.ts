// 自動更新の IPC を登録する。electron-updater の autoUpdater を controller に渡すだけ。
// 確かめるのは利用者が頼んだときだけ（起動時に自動で確かめない）。開発中・app-update.yml が無いときは何もしない。
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { autoUpdater } from 'electron-updater';
import { broadcast, handle } from '../ipc/handle';
import { createUpdateController, type UpdaterLike } from './controller';

/** 更新を確かめられる状態か。配布版で、publish の設定から作られた app-update.yml があるときだけ */
export function updaterEnabled(): boolean {
  if (!app.isPackaged) return false;
  try {
    return fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'));
  } catch {
    return false;
  }
}

export function registerUpdate(): void {
  const controller = createUpdateController(autoUpdater as unknown as UpdaterLike, {
    enabled: updaterEnabled(),
    currentVersion: app.getVersion(),
    onChange: (s) => broadcast('update:state', s),
  });
  handle('update:state', () => controller.state());
  handle('update:check', () => controller.check());
  handle('update:download', () => controller.download());
  handle('update:install', () => controller.install());
}
