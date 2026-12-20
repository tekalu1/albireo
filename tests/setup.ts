import { vi } from 'vitest';

// 並列の試験が Electron 本体を同時に展開するのを防ぐ。必要な API は各試験で差し替える。
vi.mock('electron', () => ({}));

// 実行している PC に入っている本物のプロバイダーの鍵を試験へ漏らさない。
// （漏れると fast の判定や使用量の確認が有効になり、fetch の呼び順が環境で変わる）
for (const name of ['FIREWORKS_API_KEY', 'OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY']) delete process.env[name];
