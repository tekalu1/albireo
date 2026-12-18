import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';

// 窓ごとに HTML を 1 枚ずつ持つ（このファイルは親だけが直す。窓を足したいときは親に頼む）。
// voice は単位 D の見えない窓（マイクの取り込みと再生。Pleiad の web/voice を動かす所）
// preview-window・pleiad-page は単位 E のコンテンツの窓（Pleiad のプレビューの窓と、そのタブの中のページ。src/pleiad の写しを動かす所）
const pages = ['main', 'settings', 'onboarding', 'overlay', 'voice', 'preview-window', 'pleiad-page', 'notes'] as const;

// Pleiad の desktop/*.cjs（プレビューの窓の管理と、その窓の preload）は束ねずに out/main/pleiad/ へ写す。
// preview-windows.cjs は自分の隣の preview-window-preload.cjs を窓の preload にし、../web/*.mjs を require するので、並びを保つ。
const PLEIAD_DESKTOP = ['desktop/preview-windows.cjs', 'desktop/preview-windows-logic.cjs', 'desktop/preview-window-preload.cjs',
  'desktop/window-trust.cjs', 'desktop/panel-window.cjs', 'web/preview-tab-rule.mjs', 'web/page-request.mjs'];
const copyPleiadDesktop = (): Plugin => ({
  name: 'copy-pleiad-desktop',
  writeBundle(options) {
    const out = options.dir ?? resolve('out/main');
    for (const rel of PLEIAD_DESKTOP) {
      mkdirSync(dirname(resolve(out, 'pleiad', rel)), { recursive: true });
      copyFileSync(resolve('src/pleiad', rel), resolve(out, 'pleiad', rel));
    }
  },
});

export default defineConfig({
  main: {
    // koffi・sherpa-onnx-node などのネイティブは束ねない（dependencies に入れれば自動で外に出る）
    plugins: [externalizeDepsPlugin(), copyPleiadDesktop()],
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
      // Pleiad の辞書（src/pleiad/web/locales/*.json。i18n.mjs が fetch で読む）は data: に埋め込まない（窓の CSP の connect-src が 'self' のため）
      assetsInlineLimit: (file: string) => (file.endsWith('.json') ? false : undefined),
      rollupOptions: {
        input: Object.fromEntries(pages.map((p) => [p, resolve(`src/renderer/${p}.html`)])),
      },
    },
  },
});
