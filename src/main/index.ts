// Albireo の本体の入口。窓を作り、各単位の register を呼ぶだけ。
// 各単位は自分のフォルダーの index.ts の register 関数の中身を育てる（このファイルは親だけが直す）。
import { app, BrowserWindow } from 'electron';
import { registerAgent } from './agents';
import { registerApp } from './app-ipc';
import { registerComputer } from './computer';
import { registerContent } from './content';
import { registerSettings } from './settings';
import { runSmoke } from './smoke';
import { registerUpdate } from './update';
import { registerVoice } from './voice';
import { createMainWindow } from './windows/main-window';
import { createTray } from './windows/tray';

app.setName('Albireo');
if (!app.requestSingleInstanceLock()) app.quit();

app.whenReady().then(async () => {
  // メニューバーの常駐アプリとして使う（Mac では Dock に出さない）
  if (process.platform === 'darwin') app.dock?.hide();
  registerApp();
  registerSettings();
  registerAgent();
  registerComputer();
  registerVoice();
  registerContent();
  registerUpdate();
  const main = createMainWindow();
  createTray();
  if (process.env.ALBIREO_SMOKE_DIR) void runSmoke(main, process.env.ALBIREO_SMOKE_DIR);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createMainWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
