import { vi } from 'vitest';

// 並列の試験が Electron 本体を同時に展開するのを防ぐ。必要な API は各試験で差し替える。
vi.mock('electron', () => ({}));
