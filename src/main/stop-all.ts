const order = ['computer', 'agent', 'voice'] as const;
type Part = typeof order[number];
const handlers: Partial<Record<Part, () => void>> = {};

export function registerStopHandler(part: Part, stop: () => void): void {
  handlers[part] = stop;
}

/** 画面の応答を待たずマウスを解放し、応答の終了で発生する読み上げも最後に止める。 */
export function stopAll(): void {
  for (const part of order) {
    try { handlers[part]?.(); }
    catch { console.warn('app.stopFailed', part); }
  }
}
