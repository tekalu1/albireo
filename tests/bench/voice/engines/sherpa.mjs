// sherpa-onnx-node 2.0.4 で ONNX モデルを CPU 推論する（アプリの CPU 経路と同じ読み方）。
//   cohere-transcribe: Cohere Transcribe 2.0 Nano の ONNX（src/main/voice/sherpa-worker.mjs と同じ設定。言語ごとに認識器を作る）
//   transducer       : RNN-T 系（Kanaria など。encoder / decoder / joiner）。Kanaria は前後 320ms の無音と 10ms のフェードが精度の前提
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { SAMPLE_RATE, toFloat32 } from '../wav.mjs';

const require = createRequire(import.meta.url);
const { OfflineRecognizer } = require('sherpa-onnx-node');

const FADE_MS = 10;

function need(dir, file) {
  const path = join(dir, file);
  if (!existsSync(path)) throw new Error(`モデルのファイルが無い: ${path}`);
  return path;
}

/** 先頭・末尾に無音を足し、声の端を 10ms でフェードする（Kanaria の前処理） */
export function padWithSilence(samples, padMs, fadeMs = FADE_MS) {
  if (!padMs) return samples;
  const pad = Math.round(padMs * SAMPLE_RATE / 1000);
  const fade = Math.round(fadeMs * SAMPLE_RATE / 1000);
  const out = new Float32Array(samples.length + pad * 2);
  out.set(samples, pad);
  const n = Math.min(fade, samples.length);
  for (let i = 0; i < n; i++) {
    out[pad + i] *= i / n;
    out[pad + samples.length - 1 - i] *= i / n;
  }
  return out;
}

export function createSherpa({ name, kind, dir, numThreads = 4, featureDim = 80, encoder, decoder, joiner, padMs = 0 }) {
  let recognizerFor;
  if (kind === 'cohere-transcribe') {
    const encoderPath = need(dir, 'encoder.onnx');
    const decoderPath = need(dir, 'decoder.onnx');
    const tokens = need(dir, 'tokens.txt');
    const recognizers = new Map();
    recognizerFor = (language) => {
      if (!recognizers.has(language)) {
        recognizers.set(language, new OfflineRecognizer({
          featConfig: { sampleRate: SAMPLE_RATE, featureDim: 128 },
          modelConfig: {
            cohereTranscribe: { encoder: encoderPath, decoder: decoderPath, language, usePunct: 1, useItn: 1 },
            tokens, numThreads, provider: 'cpu', debug: 0,
          },
          decodingMethod: 'greedy_search',
        }));
      }
      return recognizers.get(language);
    };
  } else if (kind === 'transducer') {
    const encName = encoder ?? (existsSync(join(dir, 'encoder.q8.onnx')) ? 'encoder.q8.onnx' : 'encoder.onnx');
    const rec = new OfflineRecognizer({
      featConfig: { sampleRate: SAMPLE_RATE, featureDim },
      modelConfig: {
        transducer: {
          encoder: need(dir, encName),
          decoder: need(dir, decoder ?? 'decoder.onnx'),
          joiner: need(dir, joiner ?? 'joiner.onnx'),
        },
        tokens: need(dir, 'tokens.txt'), numThreads, provider: 'cpu', debug: 0, modelType: 'transducer',
      },
      decodingMethod: 'greedy_search',
    });
    recognizerFor = () => rec;
  } else {
    throw new Error(`知らない sherpa の種類: ${kind}（cohere-transcribe か transducer）`);
  }

  async function transcribe(pcm, { language = 'ja' } = {}) {
    const rec = recognizerFor(language);
    const samples = padWithSilence(toFloat32(pcm), padMs);
    const stream = rec.createStream();
    stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples });
    const started = performance.now();
    rec.decode(stream);
    const ms = performance.now() - started;
    return { text: rec.getResult(stream).text ?? '', ms };
  }

  async function close() {}

  return { name, transcribe, close };
}
