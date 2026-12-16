import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// 単体の試験：tests/unit/<単位>/*.test.ts。変えた所の試験だけ流すときは `npx vitest run tests/unit/<単位>`。
export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: { include: ['tests/unit/**/*.test.ts'], environment: 'node' },
});
