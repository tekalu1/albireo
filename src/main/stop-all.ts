import type { StopSource } from '@shared/agent';

const order = ['computer', 'agent', 'voice'] as const;
type Part = typeof order[number];
const handlers: Partial<Record<Part, (source: StopSource) => void>> = {};

export function registerStopHandler(part: Part, stop: (source: StopSource) => void): void {
  handlers[part] = stop;
}

/** 画面の応答を待たずマウスを解放し、応答の終了で発生する読み上げも最後に止める。 */
export function stopAll(source: StopSource = 'button'): void {
  for (const part of order) {
    try { handlers[part]?.(source); }
    catch { console.warn('app.stopFailed', part); }
  }
}
