// 単位 F（オンボーディング）の型と IPC。持ち主：単位 F。
// 中身：エージェントとの接続・キャラの設定・必要なもののダウンロード（声のモデルなど）。

export interface DownloadItem {
  id: string;
  label: string;
  bytes: number;
  /** どの単位が使うか（声のモデルは D、操作のモデルは C が id と URL を決め、F が束ねて進み具合を見せる） */
  owner: 'voice' | 'computer' | 'agent';
}

export type DownloadProgress = { id: string; received: number; total: number; done: boolean; error?: string; missing?: number };

export type OnboardingInvoke = {
  /** again = 2 回目から（エージェントが使えないときだけ開く。O-22） */
  'onboarding:state': { req: void; res: { again: boolean } };
  'onboarding:downloads': { req: void; res: DownloadItem[] };
  'onboarding:startDownload': { req: { id: string }; res: void };
  /** 手元にある Claude Code などを探す */
  'onboarding:detectAgents': { req: void; res: { kind: string; found: boolean; path?: string }[] };
  /** 「同意してはじめる」。onboarded を立て、窓を閉じる */
  'onboarding:finish': { req: void; res: void };
};

export type OnboardingEvents = {
  'onboarding:progress': DownloadProgress;
};
