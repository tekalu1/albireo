// 非表示の通話窓。マイクと再生で同じ時計を使い、実際に鳴っている間だけ音量を測る。
import { createCapture } from './capture.mjs';
import { createPlayer } from './player.mjs';
import { createSendGate } from './send-gate.mjs';

const bridge = window.albireo;
const context = new AudioContext();
let capture: ReturnType<typeof createCapture> | undefined;
let inputEpoch = -1;
let off = false;
let current = 0;
const METER_HZ = 30;
let meter: number | undefined;

function measure() {
  if (!current) return;
  const level = Math.min(1, player.level() * 5);
  void bridge.invoke('voice:output', { id: current, level });
}
function finish() {
  clearInterval(meter);
  if (current) void bridge.invoke('voice:output', { id: current, level: 0, done: true });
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

bridge.on('voice:play', event => {
  switch (event.type) {
    case 'cancel': player.cancel(); break;
    case 'seg':
      if (context.state === 'suspended') void context.resume();
      player.seg(event.id);
      break;
    case 'chunk': player.chunk(event.id, event.bytes); break;
    case 'end': player.end(event.id); break;
    case 'fail': player.fail(event.id); break;
  }
});

function stopMic() {
  void capture?.stop();
  capture = undefined;
}

bridge.on('voice:capture', ({ epoch, enabled, micId, speakerId }) => {
  const audio = context as AudioContext & { setSinkId?: (id: string) => Promise<void> };
  void audio.setSinkId?.(speakerId ?? '').catch(() => audio.setSinkId?.('')).catch(() => {});
  if (epoch === inputEpoch) return;
  inputEpoch = epoch;
  stopMic();
  if (!enabled || off) return;
  const gate = createSendGate();
  const mic = createCapture({
    context, deviceId: micId,
    onFrame(frame) {
      if (off || capture !== mic) return;
      const frames = gate.push(frame).map(data => new Uint8Array(data));
      void bridge.invoke('voice:input', { epoch, frames, rms: frame.rms });
    },
  });
  capture = mic;
  void mic.start().then(() => {
    if (capture === mic) void bridge.invoke('voice:device', { epoch, active: true });
  }).catch(() => {
    if (capture !== mic) return;
    stopMic();
    void bridge.invoke('voice:device', { epoch, active: false });
  });
});

function sync() { void bridge.invoke('voice:sync', undefined); }
bridge.on('app:state', ({ state }) => {
  if (off === (state === 'off')) return;
  off = state === 'off';
  if (off) { stopMic(); player.cancel(); }
  sync();
});
bridge.on('settings:changed', sync);
window.addEventListener('pagehide', () => { stopMic(); player.close(); void context.close(); });
sync();
