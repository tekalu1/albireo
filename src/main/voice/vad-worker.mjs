// 人の声かどうかを見る子プロセス（utilityProcess）。sherpa-onnx-node に入っている Silero VAD v5 をここでだけ読む。
// 咳・物音・机を叩く音のような、音は大きいが声ではない音で、読み上げを止めたり話しかけられたと受け取ったりしないために使う（Issue #32）。
// 部品の中で落ちても、この子が死ぬだけで本体は落ちない（本体は音の大きさだけの判定に戻る）。音はどこにも残さない。
// 上り: { id, t: 'probe' } 部品を読む / { id, t: 'open', file } モデルを読む / { id, t: 'frame', pcm } 16kHz s16le の音 / { id, t: 'reset' }
// 下り: { id, d? } d は、この音を入れた時点で声が続いているか / { id, error: true }
const SAMPLE_RATE = 16000;
// Silero VAD v5 の既定に近い値。短い咳（0.2 秒未満）は声にせず、0.3 秒黙れば声の区切りとする
// 1 つの声の区切りの長さの上限（秒）。超えたら区切り直すだけで、声の判定は続く
const MAX_SPEECH_SECONDS = 20;
const CONFIG = Object.freeze({ threshold: 0.5, minSpeechDuration: 0.2, minSilenceDuration: 0.3, windowSize: 512, maxSpeechDuration: MAX_SPEECH_SECONDS });
const BUFFER_SECONDS = 30;
let sherpa = null, vad = null;

/** s16le のバイト列を -1〜1 の数に */
function floats(pcm) {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const out = new Float32Array(Math.floor(pcm.byteLength / 2));
  for (let i = 0; i < out.length; i++) out[i] = view.getInt16(i * 2, true) / 32768;
  return out;
}

function run(message) {
  switch (message.t) {
    case 'probe':
      sherpa = require('sherpa-onnx-node');
      return {};
    case 'open':
      vad = new sherpa.Vad({
        sileroVad: { model: String(message.file), ...CONFIG },
        sampleRate: SAMPLE_RATE, numThreads: 1, provider: 'cpu', debug: 0,
      }, BUFFER_SECONDS);
      return {};
    case 'frame': {
      vad.acceptWaveform(floats(message.pcm));
      const d = vad.isDetected();
      // 区切られた声の断片は使わない。溜めないよう捨て続ける
      while (!vad.isEmpty()) vad.pop();
      return { d };
    }
    case 'reset':
      vad?.reset();
      return {};
    default: throw new Error('vad.unknown');
  }
}

process.parentPort.on('message', ({ data }) => {
  try { process.parentPort.postMessage({ id: data.id, ...run(data) }); }
  catch { process.parentPort.postMessage({ id: data.id, error: true }); }
});
