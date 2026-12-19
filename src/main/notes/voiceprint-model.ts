// 話者を分ける声の特徴のモデルの出どころと確かめ。議事録の実行時（voiceprint.ts）と初回設定の取得（voice/downloads.ts）の両方が使う。
export const VOICE_MODEL = Object.freeze({
  id: 'campplus-zh-en-16k-advanced',
  file: '3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx',
  // k2-fsa/sherpa-onnx のリリースの添付（タグ名の綴りは出どころのまま）
  url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx',
  bytes: 28_281_165,
  sha256: '53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b',
  maxBytes: 64 * 1024 * 1024,
  dim: 192,
});
