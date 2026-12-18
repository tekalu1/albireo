// PC の音（相手の声）を録る口。Pleiad（OzEngineJP/pleiad）の desktop/system-audio.cjs と display-media.cjs（Apache-2.0）から移植。
// レンダラー（声の隠れ窓）が getDisplayMedia の直前に armSystemAudio を呼び、その後の数秒だけ、画面の求めに「PC の音（loopback）」で答える。
// 画面の映像はレンダラーがすぐ止める（使うのは音だけ）。macOS では画面収録の許可が要る（許可が無ければ取れず、マイクだけで続ける）。
import { app, desktopCapturer, session } from 'electron';

/** 求めに答える間（arm から） */
const ARM_MS = 5000;
let armedUntil = 0;

export const systemAudioSupported = (): boolean => process.platform === 'darwin' || process.platform === 'win32';

/** app の ready の前に呼ぶ（macOS で PC の音を画面の共有と一緒に取る機能を入れる） */
export function enableSystemAudioFeatures(): void {
  if (process.platform !== 'darwin') return;
  const features = ['MacLoopbackAudioForScreenShare', 'MacCatapLoopbackAudioForScreenShare'];
  const current = app.commandLine.getSwitchValue('enable-features');
  const merged = [...new Set([...current.split(',').filter(Boolean), ...features])].join(',');
  app.commandLine.appendSwitch('enable-features', merged);
}

export function armSystemAudio(): boolean {
  if (!systemAudioSupported()) return false;
  armedUntil = Date.now() + ARM_MS;
  return true;
}

/** ready の後に 1 回呼ぶ */
export function registerSystemAudio(): void {
  if (!systemAudioSupported()) return;
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    if (Date.now() > armedUntil) { callback({}); return; }
    armedUntil = 0;
    desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      .then(sources => (sources[0] ? callback({ video: sources[0], audio: 'loopback' }) : callback({})))
      .catch(() => callback({}));
  });
}
