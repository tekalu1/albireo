// 非表示の通話窓。マイクと再生で同じ時計を使い、実際に鳴っている間だけ音量を測る。
import { Albireo } from '../foundation';
import { CaptureError, createCapture } from './capture.mjs';
import { createRecorder } from './notes-capture.mjs';
import { createPlayer } from './player.mjs';
import { speakerSelector } from './sink';
import { createSendGate } from './send-gate.mjs';

const bridge = window.albireo;
const context = new AudioContext();
const selectSpeaker = speakerSelector(context);
let outputId = '';
let outputChange = 0;
let capture: ReturnType<typeof createCapture> | undefined;
let inputEpoch = -1;
let off = false;
let current = 0;
const METER_HZ = 30;
let meter: number | undefined;

// 字幕と同じ文節に分ける。合成器は語の時刻を返さないので、文の実際の長さを文字数で按分する。
const ends = new Map<number, number[]>();
let lastWord = 0;
function measure() {
  if (!current) return;
  const level = Math.min(1, player.level() * 5);
  const pos = player.position();
  const boundaries = ends.get(current);
  let wordIndex: number | undefined;
  if (pos?.id === current && pos.total && boundaries) {
    const progress = pos.elapsed / pos.total;
    while (lastWord + 1 < boundaries.length && boundaries[lastWord] <= progress) wordIndex = ++lastWord;
  }
  void bridge.invoke('voice:output', { id: current, level, wordIndex });
}
function finish() {
  clearInterval(meter);
  if (current) void bridge.invoke('voice:output', { id: current, level: 0, done: true });
  ends.delete(current);
  lastWord = 0;
  current = 0;
}

const player = createPlayer({
  context,
  onEvent(event) {
    if (event.type === 'segstart' && event.id) {
      finish();
      current = event.id;
      measure();
      meter = window.setInterval(measure, Math.round(1000 / METER_HZ));
    } else if (event.type === 'cancel' || event.type === 'idle' ||
      (event.type === 'segend' && event.id === current)) finish();
  },
});

// 言い足しの認識待ちと出力機器の切り替えが重なったら、両方が終わってから鳴らす。
let held = false, switching = false;
function syncPlayback() {
  if (held || switching) player.pause();
  else player.resume();
}

bridge.on('voice:play', event => {
  switch (event.type) {
    case 'hold': held = event.on; syncPlayback(); break;
    case 'cancel': ends.clear(); player.cancel(); syncPlayback(); break;
    case 'seg': {
      if (context.state === 'suspended') void context.resume();
      const words: string[] = Albireo().ui.words(event.text, event.lang);
      let n = 0;
      ends.set(event.id, words.map(word => (n += word.length) / event.text.length));
      player.seg(event.id);
      break;
    }
    case 'chunk': player.chunk(event.id, event.bytes); break;
    case 'end': player.end(event.id); break;
    case 'fail': ends.delete(event.id); player.fail(event.id); break;
  }
});

function stopMic() {
  void capture?.stop();
  capture = undefined;
}

// ---- 会話のマイクの開き直し ----
/** 切れたマイクを開き直すまでの間（ms） */
const MIC_RETRY_MS = 400;
/** 続けて切れたとみなす間（ms）と、その間に開き直す回数。超えたら本体へ失敗を知らせ、設定で選び直してもらう */
const MIC_RECOVER_WINDOW_MS = 30_000;
const MIC_RECOVER_LIMIT = 2;
let micRecoverAt: number[] = [];

function startMic(epoch: number, micId: string | undefined): void {
  const gate = createSendGate();
  const mic = createCapture({
    context, deviceId: micId,
    onFrame(frame) {
      if (off || capture !== mic) return;
      const frames = gate.push(frame).map(data => new Uint8Array(data));
      void bridge.invoke('voice:input', { epoch, frames, rms: frame.rms });
    },
    // マイクを抜いた・OS が止めた・機器が変わった。開き直し、だめなら理由を本体へ返す
    onEnded() {
      if (capture !== mic) return;
      void recoverMic(epoch, micId, mic);
    },
  });
  capture = mic;
  void mic.start().then(() => {
    if (capture === mic) void bridge.invoke('voice:device', { epoch, active: true });
  }).catch((error: unknown) => {
    if (capture !== mic) return;
    stopMic();
    void bridge.invoke('voice:device', { epoch, active: false, reason: error instanceof CaptureError ? error.reason : 'unavailable' });
  });
}

async function recoverMic(epoch: number, micId: string | undefined, dead: ReturnType<typeof createCapture>): Promise<void> {
  if (capture !== dead) return;
  stopMic();
  const now = performance.now();
  micRecoverAt = micRecoverAt.filter((t) => now - t < MIC_RECOVER_WINDOW_MS);
  if (micRecoverAt.length >= MIC_RECOVER_LIMIT) {
    void bridge.invoke('voice:device', { epoch, active: false, reason: 'ended' });
    return;
  }
  micRecoverAt.push(now);
  await new Promise((r) => setTimeout(r, MIC_RETRY_MS));
  if (epoch !== inputEpoch || off) return;   // その間に止められた・切り替えられた
  startMic(epoch, micId);
}

bridge.on('voice:capture', ({ epoch, enabled, micId, speakerId }) => {
  const target = speakerId ?? '';
  if (target !== outputId) {
    outputId = target;
    const change = ++outputChange;
    switching = true;
    syncPlayback();
    void selectSpeaker(target).catch(() => {
      // 通話は指定機器が使えなければ既定に戻す。試験音は別の機器へ流さない。
      if (change === outputChange && target) { outputId = ''; return selectSpeaker(); }
    }).catch(() => {}).finally(() => {
      if (change !== outputChange) return;
      switching = false;
      syncPlayback();
    });
  }
  if (epoch === inputEpoch) return;
  inputEpoch = epoch;
  stopMic();
  micRecoverAt = [];
  if (!enabled || off) return;
  startMic(epoch, micId);
});

// ---- 議事録の録音（Issue #12）。本体が notes:capture で開け閉めする。録音中は会話のマイクを本体が止める ----
let notes: ReturnType<typeof createRecorder> | undefined;
let notesEpoch = -1;
let notesPaused = false;
function stopNotes() {
  void notes?.stop();
  notes = undefined;
}
bridge.on('notes:capture', ({ epoch, on, paused, micId, system }) => {
  notesPaused = paused;
  if (epoch === notesEpoch && (on === !!notes)) return;
  notesEpoch = epoch;
  stopNotes();
  if (!on) return;
  const rec = createRecorder({
    arm: () => bridge.invoke('notes:armSystem', undefined).catch(() => false),
    onFrame(mic: ArrayBuffer, sys: ArrayBuffer | null, level: number) {
      if (notes !== rec || notesPaused) return;
      void bridge.invoke('notes:frames', { epoch, mic: new Uint8Array(mic), ...(sys ? { system: new Uint8Array(sys) } : {}), level });
    },
    onSystem(state: 'on' | 'off' | 'denied' | 'lost' | 'unsupported') {
      if (notes === rec) void bridge.invoke('notes:captureState', { epoch, mic: 'on', system: state });
    },
    onFailure() {
      if (notes !== rec) return;
      stopNotes();
      void bridge.invoke('notes:captureState', { epoch, mic: 'failed', system: 'off' });
    },
  });
  notes = rec;
  void rec.start({ micId, system }).then(({ system: state }: { system: 'on' | 'off' | 'denied' | 'lost' | 'unsupported' }) => {
    if (notes === rec) void bridge.invoke('notes:captureState', { epoch, mic: 'on', system: state });
  }).catch(() => {
    if (notes !== rec) return;
    stopNotes();
    void bridge.invoke('notes:captureState', { epoch, mic: 'failed', system: 'off' });
  });
});

function sync() { void bridge.invoke('voice:sync', { off }); }
bridge.on('app:state', ({ state }) => {
  if (off === (state === 'off')) return;
  off = state === 'off';
  if (off) { stopMic(); player.cancel(); }
  sync();
});
bridge.on('settings:changed', sync);
window.addEventListener('pagehide', () => { stopMic(); stopNotes(); player.close(); void context.close(); });
sync();
