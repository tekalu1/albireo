import type { UiElement } from '@shared/computer';

export interface WindowTarget { hwnd: number; pid: number; title: string; app?: string; rect?: { left: number; top: number; right: number; bottom: number } }
export type Element = UiElement & { fillable: boolean; automationId?: string; expanded?: boolean; empty?: boolean };
export type InputMode = 'append' | 'newLine' | 'replace';
export type ActionResult = { matched?: boolean; appended?: boolean; menu?: string[]; delivered?: boolean };
export interface Desktop {
  windows(): WindowTarget[];
  elements(win: WindowTarget, signal: AbortSignal): Promise<Element[]>;
  act(win: WindowTarget, item: Element, signal: AbortSignal, text?: string, mode?: InputMode): Promise<ActionResult>;
  close(): void;
}
