import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// 単体の試験：tests/unit/<単位>/*.test.ts。画面の試験：tests/renderer/*.test.ts。変えた所の試験だけ流すときは `npx vitest run tests/unit/<単位>`。
// src/pleiad/tests/browser は Pleiad（OzEngineJP/pleiad）のプレビューの画面の試験の写し（jsdom。ファイルの頭の @vitest-environment で決まる）。
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: {
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/unit/**/*.test.ts', 'tests/renderer/**/*.test.ts', 'src/pleiad/tests/browser/**/*.test.tsx'],
    environment: 'node',
  },
});
