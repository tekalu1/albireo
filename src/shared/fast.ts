// 「レスポンスを速くする」（決定モデル）の型と IPC。持ち主：単位 F（設定・オンボーディング）と B（判断の口）。
// モデルの名前は画面に出さない。手元で動かす実行系は src/main/fast/decision.ts の口に差し込む。
import type { FireworksIssue } from './agent';
import type { KeyTestResult } from './settings';

export type FastWay = 'local' | 'openrouter';

/** 設定の値。way が無いのは ON にしてまだ選んでいないときだけ */
export interface FastSettings {
  enabled: boolean;
  way?: FastWay;
}

export type FastAccelerator = 'nvidia' | 'metal' | 'cpu';
export type FastDownloadState = 'none' | 'run' | 'verify' | 'stop' | 'space' | 'network' | 'checksum' | 'memory' | 'ok';

export interface FastDownloadStatus {
  state: FastDownloadState;
  received: number;
  total: number;
  /** 空きが足りないときの不足量（byte） */
  missing?: number;
}

export interface FastStatus {
  /** 手元で動かすのに要るメモリがあるか */
  memoryEnough: boolean;
  hasKey: boolean;
  issue: FastOpenRouterIssue;
  accelerator: FastAccelerator;
  download: FastDownloadStatus;
}

/** OpenRouter の決定モデルが 401・402 で落ちたときの知らせ。null は直ったとき */
export type FastOpenRouterIssue = FireworksIssue | 'key' | null;

export type FastInvoke = {
  'fast:state': { req: void; res: FastStatus };
  /** OpenRouter のキーを、決定モデルの口（decisions）で試す。value が無ければ保存済み */
  'fast:testKey': { req: { value?: string }; res: KeyTestResult };
};

export type FastEvents = {
  'fast:openRouterIssue': FastOpenRouterIssue;
};
