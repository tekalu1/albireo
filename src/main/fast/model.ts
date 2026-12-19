import type { Asset, Model } from '../voice/model-download';

function asset(file: string, bytes: number, sha256: string): Asset {
  return { file, bytes, sha256, url: 'https://github.com/tekalu1/albireo-decider/releases/download/v1.2.0-2/' + file };
}

const mac = process.platform === 'darwin';
export const runtime = mac
  ? asset('albireo-decider-macos-arm64-metal.zip', 10_358_770,
    'eef6653e2398e7bdbdd0b5a28bcb31b04aa52d6b1ca1fca2d889cf3582cc8253')
  : asset('albireo-decider-windows-x64-vulkan.zip', 14_976_935,
    '44f2b225c15d2f10a0784de8facfb2deda924676f91a9d12784ac53d80c959ae');
// ZIP 更新時には展開した一式の照合値も更新する（runtime.ts の runtimeDigest）。
export const runtimeHash = mac
  ? '75da6a7c31af245841ebe81bca7bc8cd8aca38c1052e9cbdffdefc768acd3e96'
  : '76bf987174bb1a41e7911893cbc9bf27b0a2bcac050b71ecec96e02ae25e027e';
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
