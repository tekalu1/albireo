import type { Asset, Model } from '../voice/model-download';

// 公開時に Windows 版の SHA-256 を更新し、Mac 版のサイズと SHA-256 を設定する。
function asset(file: string, bytes: number, sha256 = ''): Asset {
  return { file, bytes, sha256, url: 'https://github.com/tekalu1/albireo-decider/releases/download/v1.2.0-1/' + file };
}

const mac = process.platform === 'darwin';
export const runtime = mac
  ? asset('albireo-decider-macos-arm64-metal.zip', 0)
  : asset('albireo-decider-windows-x64-vulkan.zip', 14_979_233,
    '09f07fff93c2a31b6dbebacbea3ababb2e506e472f9428a5909838aa5d6d0290');
// ZIP 更新時には展開した一式の照合値も更新する（runtime.ts の runtimeDigest）。
export const runtimeHash = mac ? '' : 'b3d05d564eeed3b31f79df6d9a7b7562cf648fe62b9c3082202a7e5dcb12bae7';
export const projector = asset('mmproj-pplx-decider-flash-v1.2-q4_k_m.gguf', 237_958_976,
  '484d45286b60c52afcce5b4172d1eb887f86ae2d7d592c2c56ba341839031f36');
// 先頭を渡すと llama.cpp が残りを同じ場所から読む。
export const weights = [
  asset('pplx-decider-flash-v1.2-q4_k_m-00001-of-00002.gguf', 1_592_241_056,
    'a3d798e14d0f8f58bfe4ea754fc042f04b1ebade16bdbf93f685815ec5eca0d2'),
  asset('pplx-decider-flash-v1.2-q4_k_m-00002-of-00002.gguf', 1_150_318_496,
    'd798c4c0110f0acd68deba731f72fd306c7a238d9d1ba3548f9240b60d73bba7'),
];
export const FAST_MODEL: Model = {
  dirName: 'decider-flash-v1.2',
  files: [runtime, ...weights, projector],
};
export const FAST_BYTES = FAST_MODEL.files.reduce((n, f) => n + f.bytes, 0);
