import type { AlbireoBridge } from '../shared/ipc';

declare global {
  interface Window {
    /** preload の口（src/preload/index.ts） */
    albireo: AlbireoBridge;
  }
}
export {};
