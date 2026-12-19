import type { UiElement } from '@shared/computer';

export interface WindowTarget { hwnd: number; pid: number; title: string; app?: string; rect?: { left: number; top: number; right: number; bottom: number } }
export type Element = UiElement & { popup?: number; fillable: boolean; expanded?: boolean; empty?: boolean };
export type InputMode = 'append' | 'newLine' | 'replace';
export type ActionResult = { matched?: boolean; appended?: boolean; menu?: string[]; delivered?: boolean };
export interface Desktop {
  windows(): WindowTarget[];
  focus(win: WindowTarget, maximize: boolean, signal: AbortSignal): Promise<void>;
  checkForeground?(win: WindowTarget, item: Element): number;
  elements(win: WindowTarget, signal: AbortSignal): Promise<Element[]>;
  act(win: WindowTarget, item: Element, signal: AbortSignal, text?: string, mode?: InputMode, expectedForeground?: number): Promise<ActionResult>;
  close(): void;
}
