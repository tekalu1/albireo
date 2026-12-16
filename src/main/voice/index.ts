// 声（マイク → 文字起こし → エージェント、返事 → 読み上げ → キャラの口）。持ち主：単位 D。
import { handle } from '../ipc/handle';
import { loadSettings } from '../store/settings';

let micOn = true;

export function registerVoice(): void {
  micOn = loadSettings().call.micOnAtStart;
  handle('voice:setMic', ({ on }) => { micOn = on; /* TODO(D) */ });
  handle('voice:stopSpeaking', () => { /* TODO(D) */ });
  handle('voice:status', () => ({ micOn, sttReady: false, ttsReady: false }));
}
