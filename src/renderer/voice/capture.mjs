// Pleiad web/voice/capture.mjs（Apache-2.0）から Albireo 用に移植。
// マイクの取り込み（通話モード）。getUserMedia → AudioWorklet → 16kHz s16le のフレーム。
// 出どころ: 運営者の別の製品の web/src/lib/audio/web-audio-capture-source.ts と capture-source.ts（Worklet を Blob の文字列で登録する・128 サンプルを 4096 にまとめる・
// 元レートで RMS を測ってから箱平均で 16kHz に落とす・出力を gain 0 で destination へ繋ぐ・エラーの分類）。
import { downsample, floatTo16BitPcm, rms } from './pcm.mjs';

export const UPLINK_RATE = 16000;
const FRAME_SAMPLES = 2048;   // 48kHz で約 43ms。小さくすると無音の区切りの遅れが減る（フレームは 1 秒に約 23 回）

const WORKLET_SOURCE = `
class VoiceCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.frameSamples = options.processorOptions.frameSamples;
    this.buffer = new Float32Array(this.frameSamples);
    this.filled = 0;
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;   // no input (the track is muted): do not fill with silence, or the send gate would think quiet audio is flowing
    for (let i = 0; i < channel.length; i++) {
      this.buffer[this.filled++] = channel[i];
      if (this.filled === this.frameSamples) {
        const frame = this.buffer.slice(0);
        this.port.postMessage(frame, [frame.buffer]);
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor('pleiad-voice-capture', VoiceCapture);
`;

/** getUserMedia の失敗を分類する（未知を「権限あり」にしない）: denied（権限）・no-device・busy・unavailable */
export function captureErrorReason(error) {
  const name = error?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'no-device';
  if (name === 'NotReadableError' || name === 'AbortError') return 'busy';
  return 'unavailable';
}

export class CaptureError extends Error {
  constructor(reason, cause) { super(reason); this.name = 'CaptureError'; this.reason = reason; this.cause = cause; }
}

const modules = new WeakMap();

/**
 * @param {{ deviceId?: string, context: AudioContext, onFrame: (frame: { pcm: ArrayBuffer, rms: number, ms: number }) => void, track?: MediaStreamTrack, MediaStreamImpl?: typeof MediaStream, fallback?: boolean, onEnded?: (() => void) | null }} o
 *   context は通話の開始（クリック）で作って resume 済みのもの。再生と共有する。
 *   track を渡すと getUserMedia を呼ばず、そのマイクの track を読む（チャンネルの通話。track は持ち主が止めるので、stop では止めない）
 *   fallback を true にすると、選んだマイク（deviceId）が無いとき（no-device）に既定のマイクで開き直す（notes-capture.mjs の openMic と同じ）。
 *   通話は「選んだマイクが無い」を本体へ知らせるので、既定は false のまま
 *   onEnded は自分の開いたマイクのトラックが終わった（抜いた・OS が止めた・機器が変わった）ときに呼ぶ。stop の後では呼ばない
 */
export function createCapture({ context, deviceId = "", onFrame, track = null, MediaStreamImpl = globalThis.MediaStream, fallback = false, onEnded = null }) {
  let stream = null, ownTrack = null, node = null, source = null, sink = null;

  let stopped = false;
  async function open(id = deviceId) {
    const constraints = { audio: { ...(id ? { deviceId: { exact: id } } : {}), echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } };
    // 使用中・不明は 1 回だけ 400ms 後に黙ってやり直す（負荷時に取り合いで落ちる）。権限拒否・機器なしは直し方が違うのでやり直さない
    for (let attempt = 0; ; attempt++) {
      if (stopped) throw new CaptureError('unavailable');
      try { return await navigator.mediaDevices.getUserMedia(constraints); }
      catch (e) {
        const reason = captureErrorReason(e);
        // 選んだマイクが外された・見つからない（NotFoundError・OverconstrainedError）ときは、頼まれていれば既定のマイクで開き直す
        if (reason === 'no-device' && id && fallback) {
          console.warn('[capture] selected mic not found; falling back to the default mic', e);
          return open('');
        }
        if (attempt === 0 && (reason === 'busy' || reason === 'unavailable')) { await new Promise((r) => setTimeout(r, 400)); continue; }
        throw new CaptureError(reason, e);
      }
    }
  }

  return {
    async start() {
      if (track) stream = new MediaStreamImpl([track]);
      else if (!navigator.mediaDevices?.getUserMedia) throw new CaptureError('unavailable');
      else stream = await open();
      if (stopped) return this.stop();
      // マイクを抜いた・OS が止めた・機器が変わった（トラックが終わった）ら知らせる。呼ぶ側が開き直すか、理由を本体へ返す
      if (!track) {
        ownTrack = stream?.getAudioTracks?.()[0] ?? null;
        if (ownTrack) ownTrack.onended = () => { if (!stopped) onEnded?.(); };
      }
      try {
        if (context.state === 'suspended') await context.resume();
        if (stopped) return;
        // ミュート解除で同じ AudioContext に processor を二度登録しない。
        if (!modules.has(context)) {
          const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'text/javascript' }));
          modules.set(context, context.audioWorklet.addModule(url)
            .catch(error => { modules.delete(context); throw error; })
            .finally(() => URL.revokeObjectURL(url)));
        }
        await modules.get(context);
        if (stopped) return;
        node = new AudioWorkletNode(context, 'pleiad-voice-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, processorOptions: { frameSamples: FRAME_SAMPLES } });
        const rate = context.sampleRate;
        const ms = (FRAME_SAMPLES / rate) * 1000;
        node.port.onmessage = (event) => {
          const samples = event.data;
          const level = rms(samples);   // ダウンサンプルの前に測る
          onFrame({ pcm: floatTo16BitPcm(downsample(samples, rate, UPLINK_RATE)), rms: level, ms });
        };
        source = context.createMediaStreamSource(stream);
        // 出力を 0 にして destination へ繋ぐ（繋がないと、出力に経路の無いノードを処理しないブラウザーがある）。自分の声がスピーカーへ戻ることはない
        sink = context.createGain();
        sink.gain.value = 0;
        source.connect(node);
        node.connect(sink);
        sink.connect(context.destination);
      } catch (e) {
        await this.stop();
        throw e instanceof CaptureError ? e : new CaptureError('unavailable', e);
      }
    },
    /** 何度呼んでも安全。トラックを止めるまで、タブに録音中の表示が残る */
    async stop() {
      stopped = true;
      if (ownTrack) { ownTrack.onended = null; ownTrack = null; }
      if (node) { node.port.onmessage = null; node.disconnect(); node = null; }
      source?.disconnect(); source = null;
      sink?.disconnect(); sink = null;
      if (!track) for (const own of stream?.getTracks() ?? []) own.stop();
      stream = null;

    },
  };
}
