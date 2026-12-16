// Pleiad core/voice/stt-worker.mjs と tts.mjs（Apache-2.0）から移植。
// ネイティブの推論は種類ごとに別プロセスで行う。音と文字はログに残さない。
import { join } from 'node:path';
import { createLeadingSilenceTrimmer, pcmOf } from './pcm.mjs';
import { STT_THREADS } from './stt-model.mjs';

const { OfflineRecognizer, OfflineTts } = require('sherpa-onnx-node');
let engine;

function run({ type, dir, language, pcm, text, sid, speed }) {
  const file = name => join(dir, name);
  switch (type) {
    case 'nano':
      engine = new OfflineRecognizer({
        featConfig: { sampleRate: 16000, featureDim: 128 },
        modelConfig: {
          cohereTranscribe: { encoder: file('encoder.onnx'), decoder: file('decoder.onnx'), language, usePunct: 1, useItn: 1 },
          tokens: file('tokens.txt'), numThreads: STT_THREADS, provider: 'cpu', debug: 0,
        },
        decodingMethod: 'greedy_search',
      });
      break;
    case 'decode': {
      const stream = engine.createStream();
      const bytes = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
      const samples = new Float32Array(pcm.byteLength / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = bytes.getInt16(i * 2, true) / 32768;
      stream.acceptWaveform({ sampleRate: 16000, samples });
      engine.decode(stream);
      return engine.getResult(stream).text ?? '';
    }
    case 'tts':
      engine = new OfflineTts({ model: {
        numThreads: 2, provider: 'cpu',
        supertonic: {
          durationPredictor: file('duration_predictor.int8.onnx'), textEncoder: file('text_encoder.int8.onnx'),
          vectorEstimator: file('vector_estimator.int8.onnx'), vocoder: file('vocoder.int8.onnx'),
          ttsJson: file('tts.json'), unicodeIndexer: file('unicode_indexer.bin'), voiceStyle: file('voice.bin'),
        },
      } });
      break;
    case 'generate': {
      // Electron では外部メモリーのまま音声配列を返せない。
      const audio = engine.generate({ text, enableExternalBuffer: false, generationConfig: { sid, speed, numSteps: 8, extra: { lang: language } } });
      const trim = createLeadingSilenceTrimmer(24000);
      const body = trim.push(pcmOf(audio, 24000));
      return body.length ? body : trim.finish();
    }
    default: throw new Error('voice.worker.unknown');
  }
}

process.parentPort.on('message', ({ data }) => {
  try { process.parentPort.postMessage({ id: data.id, result: run(data) }); }
  catch { process.parentPort.postMessage({ id: data.id, error: true }); }
});
