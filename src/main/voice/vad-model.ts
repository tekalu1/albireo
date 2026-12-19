// 人の声かどうかを見るモデル（Silero VAD v5、MIT）。sherpa-onnx のリリースの添付を、sha256 を確かめてから使う。
import type { Model } from './model-download';

export const VAD_MODEL: Model = Object.freeze({
  dirName: 'silero-vad-v5',
  files: [{
    file: 'silero_vad_v5.onnx', bytes: 2313101,
    sha256: '6b99cbfd39246b6706f98ec13c7c50c6b299181f2474fa05cbc8046acc274396',
    url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad_v5.onnx',
  }],
});
