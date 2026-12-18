// 本体（main）とレンダラーの間の通り道（IPC）の決まり。
// - チャンネルの名前は「場所:動き」。場所は単位ごとに 1 つ（app / agent / computer / voice / content / settings / secrets / onboarding / win / update / notes）。
// - 各単位は自分の src/shared/<場所>.ts に `XxxInvoke`（頼んで返事をもらう）と `XxxEvents`（本体から流す）を書く。
//   ここではそれを合わせるだけ。新しいチャンネルは自分の単位のファイルに足す（このファイルは触らない）。
// - preload は汎用の invoke / on だけを出す（src/preload/index.ts）。単位ごとに preload を直さなくてよい。
import type { AgentEvents, AgentInvoke } from './agent';
import type { AppEvents, AppInvoke } from './app';
import type { AttachEvents, AttachInvoke } from './attach';
import type { ComputerEvents, ComputerInvoke } from './computer';
import type { ContentEvents, ContentInvoke } from './content';
import type { NotesEvents, NotesInvoke } from './notes';
import type { OnboardingEvents, OnboardingInvoke } from './onboarding';
import type { SettingsEvents, SettingsInvoke } from './settings';
import type { UpdateEvents, UpdateInvoke } from './update';
import type { VoiceEvents, VoiceInvoke } from './voice';

/** レンダラー → 本体（ipcRenderer.invoke）。キーがチャンネル名、req が送るもの、res が返るもの */
export type IpcInvokeMap = AppInvoke & AgentInvoke & AttachInvoke & ComputerInvoke & VoiceInvoke & ContentInvoke & SettingsInvoke & OnboardingInvoke & UpdateInvoke & NotesInvoke;
/** 本体 → レンダラー（webContents.send）。キーがチャンネル名、値が中身 */
export type IpcEventMap = AppEvents & AgentEvents & AttachEvents & ComputerEvents & VoiceEvents & ContentEvents & SettingsEvents & OnboardingEvents & UpdateEvents & NotesEvents;

export type InvokeChannel = keyof IpcInvokeMap & string;
export type EventChannel = keyof IpcEventMap & string;
export type InvokeReq<C extends InvokeChannel> = IpcInvokeMap[C] extends { req: infer R } ? R : never;
export type InvokeRes<C extends InvokeChannel> = IpcInvokeMap[C] extends { res: infer R } ? R : never;

/** preload が window.albireo に載せる形 */
export interface AlbireoBridge {
  invoke<C extends InvokeChannel>(channel: C, req: InvokeReq<C>): Promise<InvokeRes<C>>;
  on<C extends EventChannel>(channel: C, cb: (payload: IpcEventMap[C]) => void): () => void;
  platform: 'win32' | 'darwin' | 'linux';
  /** OS からドロップされたファイルの、PC の上のパス（Electron の webUtils.getPathForFile） */
  pathForFile(file: File): string;
}

/** preload が通してよいチャンネルの頭。これ以外は通さない */
export const IPC_PREFIXES = ['app:', 'agent:', 'attach:', 'computer:', 'voice:', 'content:', 'settings:', 'secrets:', 'onboarding:', 'win:', 'update:', 'notes:'] as const;
export const isAllowedChannel = (ch: string): boolean => IPC_PREFIXES.some((p) => ch.startsWith(p));
