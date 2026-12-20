// Pleiad（OzEngineJP/pleiad）の web/ui/workspace-pages/notetaker/recorder.mjs（Apache-2.0、commit fa5c77882）から移植。
// 議事録の録音: マイク（自分）と PC の音（相手）を別の 2 本のまま、16kHz s16le のフレームにする。
// 2 本を同じ刻みで送る（片方が黙っていれば無音で埋める）ので、本体の区切りが 2 本で揃う。
// Albireo では声の隠れ窓（voice.html）がこれを持つ。ノートの窓を閉じても録音は続く。
// PC の音は、本体が getDisplayMedia の求めに数秒だけ答える（notes:armSystem）。取れなければマイクだけで続ける。
import { downsample, floatTo16BitPcm, rms } from './pcm.mjs';
import { CaptureError, captureErrorReason, UPLINK_RATE } from './capture.mjs';

const FRAME_SAMPLES = 4096;   // 48kHz で約 85ms（通話と同じ）
const RETRY_MS = 400;          // 使用中・不明のときに 1 回だけやり直すまで（通話と同じ）
const RECOVERY_WINDOW_MS = 30_000;
const MAX_RECOVERIES = 2; // wait: 機器が抜けた・止まったときの開き直しを 30 秒に 2 回までにし、壊れた機器で開き直し続けないこと
const RESUME_TIMEOUT_MS = 5000; // resume() が許可待ちのまま返らない場合も止める

const WORKLET_SOURCE = `
class NotesCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.frameSamples = options.processorOptions.frameSamples;
    this.count = options.processorOptions.inputs;
    this.buffers = Array.from({ length: this.count }, () => new Float32Array(this.frameSamples));
    this.filled = 0;
  }
  process(inputs) {
    let length = 0;
    for (let c = 0; c < this.count; c++) length = Math.max(length, inputs[c] && inputs[c][0] ? inputs[c][0].length : 0);
    if (!length) return true;
    for (let i = 0; i < length; i++) {
      for (let c = 0; c < this.count; c++) {
        const channel = inputs[c] && inputs[c][0];
        this.buffers[c][this.filled] = channel ? channel[i] : 0;
      }
      if (++this.filled === this.frameSamples) {
        const frames = this.buffers.map(buffer => buffer.slice(0));
        this.port.postMessage(frames, frames.map(frame => frame.buffer));
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor('albireo-notes-capture', NotesCapture);
`;

async function openMic(deviceId) {
  if (!navigator.mediaDevices?.getUserMedia) throw new CaptureError('unavailable');
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 };
  const constraints = { audio: deviceId ? { ...audio, deviceId: { exact: deviceId } } : audio };
  for (let attempt = 0; ; attempt++) {
    try { return await navigator.mediaDevices.getUserMedia(constraints); }
    catch (e) {
      const reason = captureErrorReason(e);
      // 選んだ機器が無ければ既定の機器で録る
      if (reason === 'no-device' && deviceId) return openMic('');
      if (attempt === 0 && (reason === 'busy' || reason === 'unavailable')) { await new Promise(r => setTimeout(r, RETRY_MS)); continue; }
      throw new CaptureError(reason, e);
    }
  }
}

/**
 * PC の音のトラックだけを持つ流れ。取れなければ理由（denied＝画面収録が未許可・lost＝それ以外）
 * @param {() => Promise<boolean>} arm
 * @returns {Promise<{ stream: MediaStream | null, state: 'on' | 'denied' | 'lost' | 'unsupported' }>}
 */
async function openSystem(arm) {
  try {
    if (!navigator.mediaDevices?.getDisplayMedia) return { stream: null, state: 'unsupported' };
    if (!(await arm())) return { stream: null, state: 'unsupported' };
    // 自分の音を除く指定は Windows で音声サービスごと落ちるため、通知音を含む PC 全体の音を取る。
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    for (const track of stream.getVideoTracks()) { track.stop(); stream.removeTrack(track); }
    const audio = stream.getAudioTracks()[0];
    if (audio && audio.readyState === 'live') return { stream, state: 'on' };
    for (const track of stream.getTracks()) track.stop();
    return { stream: null, state: 'lost' };
  } catch (error) {
    const name = error?.name ?? '';
    // macOS で画面収録の許可が無いと、本体の desktopCapturer が空を返し、求めは NotAllowedError で終わる
    return { stream: null, state: name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'lost' };
  }
}

/**
 * @param {{
 *   onFrame: (mic: ArrayBuffer, system: ArrayBuffer | null, level: number) => void,
 *   onSystem?: (state: 'on' | 'off' | 'denied' | 'lost' | 'unsupported') => void,
 *   onFailure?: () => void,
 *   arm: () => Promise<boolean>,
 * }} o
 */
export function createRecorder({ onFrame, onSystem, onFailure, arm }) {
  let context = null, mic = null, system = null, node = null, sink = null, moduleUrl = null, sources = [];
  let stopped = false, recoveries = [], options = { micId: '', system: false };
  let recovering = false;

  async function release() {
    if (context) context.onstatechange = null;
    if (node) { node.port.onmessage = null; node.disconnect(); node = null; }
    for (const source of sources) source.disconnect();
    sources = [];
    sink?.disconnect(); sink = null;
    for (const stream of [mic, system]) for (const track of stream?.getTracks() ?? []) { track.onended = null; track.stop(); }
    mic = null; system = null;
    if (moduleUrl) { URL.revokeObjectURL(moduleUrl); moduleUrl = null; }
    const closing = context; context = null;
    await closing?.close().catch(() => {});
  }

  // 同じ障害でマイクと AudioContext の両方から通知が来る。先に監視を外し、取り込みだけを交換する。
  // 通知が続けて届いても、開き直しを重ねない（1 回の片付けと開き直しにまとめる）。
  async function recover() {
    if (recovering) return;
    recovering = true;
    try {
      const now = performance.now();
      recoveries = recoveries.filter(time => now - time < RECOVERY_WINDOW_MS);
      await release();
      if (stopped) return;
      if (recoveries.length >= MAX_RECOVERIES) return onFailure?.();
      recoveries.push(now);
      try {
        const result = await recorder.start(options);
        if (!stopped) onSystem?.(result.system);
      } catch {
        if (!stopped) onFailure?.();
      }
    } finally {
      recovering = false;
    }
  }

  const recorder = {
    /**
     * 録り始める。マイクが開けなければ CaptureError で落ちる（PC の音だけでは録らない）
     * @param {{ micId?: string, system: boolean }} o
     * @returns {Promise<{ system: 'on' | 'off' | 'denied' | 'lost' | 'unsupported' }>}
     */
    async start(o) {
      options = { micId: o.micId || '', system: !!o.system };
      context = new AudioContext();
      try {
        mic = await openMic(options.micId);
        // 許可を待つ間に停止されたら、遅れて届いたトラックも catch で解放する。
        if (stopped) throw new CaptureError('unavailable');
        const opened = options.system ? await openSystem(arm) : { stream: null, state: 'off' };
        system = opened.stream;
        if (stopped) throw new CaptureError('unavailable');
        if (context.state === 'suspended') {
          let timer;
          try {
            await Promise.race([context.resume(), new Promise(resolve => { timer = setTimeout(resolve, RESUME_TIMEOUT_MS); })]);
          } finally { clearTimeout(timer); }
          if (context?.state !== 'running') throw new CaptureError('unavailable');
        }
        moduleUrl = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'text/javascript' }));
        await context.audioWorklet.addModule(moduleUrl);
        const micTrack = mic?.getAudioTracks()[0];
        if (micTrack?.readyState !== 'live' || context.state !== 'running') throw new CaptureError('unavailable');
        micTrack.onended = () => { void recover(); };
        context.onstatechange = () => { if (context && context.state !== 'running') void recover(); };
        const inputs = system ? 2 : 1;
        node = new AudioWorkletNode(context, 'albireo-notes-capture', { numberOfInputs: inputs, numberOfOutputs: 1, channelCount: 1, processorOptions: { frameSamples: FRAME_SAMPLES, inputs } });
        const rate = context.sampleRate;
        node.port.onmessage = event => {
          const [micFrame, systemFrame] = event.data;
          const level = Math.max(rms(micFrame), systemFrame ? rms(systemFrame) : 0);
          onFrame(
            floatTo16BitPcm(downsample(micFrame, rate, UPLINK_RATE)),
            systemFrame ? floatTo16BitPcm(downsample(systemFrame, rate, UPLINK_RATE)) : null,
            level,
          );
        };
        sources = [mic, system].filter(Boolean).map((stream, index) => {
          const source = context.createMediaStreamSource(stream);
          source.connect(node, 0, index);
          return source;
        });
        // PC の音のトラックが途中で切れた（共有の停止・機器の変化）ら知らせる。マイクは続ける（足りない方は無音で埋まる）
        const systemTrack = system?.getAudioTracks()[0];
        if (systemTrack) systemTrack.onended = () => onSystem?.('lost');
        sink = context.createGain();
        sink.gain.value = 0;
        node.connect(sink);
        sink.connect(context.destination);
        return { system: systemTrack?.readyState === 'live' ? 'on' : opened.state };
      } catch (e) {
        await release();
        throw e instanceof CaptureError ? e : new CaptureError('unavailable', e);
      }
    },
    /** 何度呼んでも安全 */
    stop() { stopped = true; return release(); },
  };
  return recorder;
}
