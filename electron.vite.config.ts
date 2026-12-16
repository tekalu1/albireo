import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';

// 窓ごとに HTML を 1 枚ずつ持つ（このファイルは親だけが直す。窓を足したいときは親に頼む）。
// voice は単位 D の見えない窓（マイクの取り込みと再生。Pleiad の web/voice を動かす所）
const pages = ['main', 'content', 'settings', 'onboarding', 'overlay', 'voice'] as const;

export default defineConfig({
  main: {
    // koffi・sherpa-onnx-node などのネイティブは束ねない（dependencies に入れれば自動で外に出る）
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': resolve('src/shared') } },
    build: { rollupOptions: { input: { index: resolve('src/main/index.ts') } } },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': resolve('src/shared') } },
    build: { rollupOptions: { input: { index: resolve('src/preload/index.ts') } } },
  },
  renderer: {
    root: resolve('src/renderer'),
    resolve: { alias: { '@shared': resolve('src/shared'), '@foundation': resolve('src/renderer/foundation') } },
    plugins: [react()],
    build: {
      rollupOptions: {
        input: Object.fromEntries(pages.map((p) => [p, resolve(`src/renderer/${p}.html`)])),
      },
    },
  },
});
