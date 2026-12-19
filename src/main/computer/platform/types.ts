import type { UiElement } from '@shared/computer';

export interface WindowTarget { hwnd: number; pid: number; title: string; app?: string; rect?: { left: number; top: number; right: number; bottom: number } }
export type Element = UiElement & { fillable: boolean; expanded?: boolean; empty?: boolean };
export type InputMode = 'append' | 'newLine' | 'replace';
export type ActionResult = { matched?: boolean; appended?: boolean; menu?: string[]; delivered?: boolean };
export interface Desktop {
  windows(): WindowTarget[];
  elements(win: WindowTarget, signal: AbortSignal): Promise<Element[]>;
  act(win: WindowTarget, item: Element, signal: AbortSignal, text?: string, mode?: InputMode): Promise<ActionResult>;
  /** 指定した窓を前面に出し、出たことを窓単位で確かめる。出せなければ false */
  activateWindow?(win: WindowTarget, signal?: AbortSignal): Promise<boolean>;
  /** 指定した窓が今のキー入力の受け手（前面の窓）かを窓単位で確かめる */
  isForegroundWindow?(win: WindowTarget): Promise<boolean>;
  /** 指定した窓か、その窓が持つダイアログが今のキー入力の受け手なら、実際に受ける窓。違えば null */
  keyboardReceiver?(win: WindowTarget): Promise<WindowTarget | null>;
  close(): void;
}
