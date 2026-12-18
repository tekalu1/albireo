// 声の特徴（話者の埋め込み）を取る子プロセス（utilityProcess）。sherpa-onnx-node の CAM++ をここでだけ読む。
// Pleiad（OzEngineJP/pleiad）の core/voice/voiceprint-runner.mjs（Apache-2.0、commit fa5c77882）から移植し、Albireo の sherpa-worker.mjs と同じ parentPort の口にした。
// 部品の中で落ちても、この子が死ぬだけで本体は落ちない。音も特徴もログに残さない。
// 上り: { id, t: 'probe' } 部品を読む / { id, t: 'open', file } モデルを読む / { id, t: 'embed', pcm } 1 行の音（16kHz s16le）の特徴
// 下り: { id, dim? , e? } / { id, error: true }
const SAMPLE_RATE = 16000;
let sherpa = null, extractor = null;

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
      extractor = new sherpa.SpeakerEmbeddingExtractor({ model: String(message.file), numThreads: 1, debug: 0, provider: 'cpu' });
      return { dim: extractor.dim };
    case 'embed': {
      const stream = extractor.createStream();
      stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples: floats(message.pcm) });
      stream.inputFinished();
      return { e: extractor.isReady(stream) ? Array.from(extractor.compute(stream, false)) : null };
    }
    default: throw new Error('voiceprint.unknown');
  }
}

process.parentPort.on('message', ({ data }) => {
  try { process.parentPort.postMessage({ id: data.id, ...run(data) }); }
  catch { process.parentPort.postMessage({ id: data.id, error: true }); }
});
