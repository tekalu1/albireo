// Albireo の本体の入口。窓を作り、各単位の register を呼ぶだけ。
// 各単位は自分のフォルダーの index.ts の register 関数の中身を育てる（このファイルは親だけが直す）。
import { app, BrowserWindow } from 'electron';
import { registerAgent } from './agents';
import { registerApp } from './app-ipc';
import { registerAttach } from './attach';
import { registerComputer } from './computer';
import { registerContent } from './content';
import { enableSystemAudioFeatures, registerNotes } from './notes';
import { registerSettings } from './settings';
import { runSmoke } from './smoke';
import { registerUpdate } from './update';
import { registerVoice } from './voice';
import { createMainWindow } from './windows/main-window';
import { createTray } from './windows/tray';

app.setName('Albireo');
if (!app.requestSingleInstanceLock()) app.quit();
// 議事録で PC の音（相手の声）を録るための機能（macOS。ready の前に入れる）
enableSystemAudioFeatures();

app.whenReady().then(async () => {
  // メニューバーの常駐アプリとして使う（Mac では Dock に出さない）
  if (process.platform === 'darwin') app.dock?.hide();
  registerApp();
  registerSettings();
  registerAgent();
  registerAttach();
  registerComputer();
  registerVoice();
  registerContent();
  registerNotes();
  registerUpdate();
  const main = createMainWindow();
  createTray();
  // 星の影の見比べ（tests/shots/orb-glow-shots.mjs）は煙試験と同じ見えない窓で撮る
  if (process.env.ALBIREO_SMOKE_DIR && process.env.ALBIREO_ORB_SHOTS) {
    const dir = process.env.ALBIREO_ORB_SHOTS;
    void import('./orb-shots').then((m) => m.runOrbShots(main, dir, process.env.ALBIREO_ORB_PLAN ?? ''));
  } else if (process.env.ALBIREO_SMOKE_DIR && process.env.ALBIREO_STOP_SHOTS) {
    // 止める仕組みの画面写し（tests/shots/stop-shots.mjs）
    const dir = process.env.ALBIREO_STOP_SHOTS;
    void import('./stop-shots').then((m) => m.runStopShots(main, dir));
  } else if (process.env.ALBIREO_SMOKE_DIR && process.env.ALBIREO_AGENT_UI_SHOTS) {
    // 作業中の画面の直し（承認済みモック agent-ui）の画面写し（tests/shots/agent-ui-shots.mjs）
    const dir = process.env.ALBIREO_AGENT_UI_SHOTS, fixture = process.env.ALBIREO_AGENT_UI_FIXTURE ?? '';
    void import('./agent-ui-shots').then((m) => m.runAgentUiShots(main, dir, fixture));
  } else if (process.env.ALBIREO_SMOKE_DIR && process.env.ALBIREO_STAR_DROP_SHOTS) {
    // 星へドロップした添付（承認済み 2026-12-19）の画面写し（tests/shots/star-drop-shots.mjs）
    const dir = process.env.ALBIREO_STAR_DROP_SHOTS, fixture = process.env.ALBIREO_STAR_DROP_FIXTURE ?? '';
    void import('./star-drop-shots').then((m) => m.runStarDropShots(main, dir, fixture));
  } else if (process.env.ALBIREO_SMOKE_DIR) void runSmoke(main, process.env.ALBIREO_SMOKE_DIR);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createMainWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
