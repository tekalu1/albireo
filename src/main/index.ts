// Albireo の本体の入口。窓を作り、各単位の register を呼ぶだけ。
// 各単位は自分のフォルダーの index.ts の register 関数の中身を育てる（このファイルは親だけが直す）。
import { app, dialog, nativeTheme } from 'electron';
import { registerAgent, subscribeStream } from './agents';
import { registerApp } from './app-ipc';
import { registerComputer } from './computer';
import { registerContent } from './content';
import { crashLogPath, installCrashLog, logCrash } from './crash-log';
import { enableSystemAudioFeatures, registerNotes } from './notes';
import { registerSettings } from './settings';
import { registerPointerSync } from './pointer-sync';
import { runSmoke } from './smoke';
import { loadSettings } from './store/settings';
import { registerUpdate } from './update';
import { registerVoice } from './voice';
import { createMainWindow, getMainWindow, openComposer } from './windows/main-window';
import { createTray } from './windows/tray';

app.setName('Albireo');
// 2 つ目の起動では窓を作らず、動いている Albireo の星を出す（隠していても・閉じていても）
if (!app.requestSingleInstanceLock()) app.quit();
else start();

function start(): void {
  installCrashLog(reportCrash);
  // 議事録で PC の音（相手の声）を録るための機能（macOS。ready の前に入れる）
  enableSystemAudioFeatures();
  app.on('second-instance', () => {
    if (app.isReady()) openComposer();
  });
  app.whenReady().then(boot).catch((error: unknown) => {
    // 途中で落ちたままロックだけ握ったプロセスを残さない（窓もトレイも無いのに、二重起動も弾かれる状態になる）
    logCrash('startup', error);
    dialog.showErrorBox('Albireo', notice('startup', crashLogPath()));
    app.exit(1);
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}

async function boot(): Promise<void> {
  nativeTheme.themeSource = 'dark';
  // メニューバーの常駐アプリとして使う（Mac では Dock に出さない）
  if (process.platform === 'darwin') app.dock?.hide();
  registerApp();
  registerSettings();
  registerAgent();
  registerPointerSync(subscribeStream);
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
  } else if (process.env.ALBIREO_SMOKE_DIR) void runSmoke(main, process.env.ALBIREO_SMOKE_DIR);
  // 星の窓が閉じられていても（設定・ノートなど別の窓が開いていても）星を開き直す
  app.on('activate', () => { if (!getMainWindow()) createMainWindow(); });
}

/** 利用者に見せる一言（設定の言葉に合わせる。設定が読めないときは日本語） */
function notice(kind: 'startup' | 'crash', log: string): string {
  let lang: 'ja' | 'en' = 'ja';
  try { lang = loadSettings().lang; } catch { /* 既定の日本語 */ }
  if (lang === 'en') {
    return kind === 'startup'
      ? `Albireo could not start.\n\nTry starting it again. If this keeps happening, restart your PC.\n\nDetails: ${log}`
      : `Something went wrong inside Albireo.\n\nIf it misbehaves, quit Albireo and start it again.\n\nDetails: ${log}`;
  }
  return kind === 'startup'
    ? `Albireo を起動できませんでした。\n\nもう一度起動してみてください。何度も起きるときは、PC を再起動してください。\n\n詳しい記録: ${log}`
    : `Albireo で予期しない問題が起きました。\n\n動きがおかしいときは、Albireo を終了して起動し直してください。\n\n詳しい記録: ${log}`;
}

/** 受け止めていない例外の知らせ（控えは installCrashLog が残す） */
function reportCrash(): void {
  dialog.showErrorBox('Albireo', notice('crash', crashLogPath()));
}
