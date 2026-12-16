// 単位 F（オンボーディング）の型と IPC。持ち主：単位 F。
// 中身：エージェントとの接続・キャラの設定・必要なもののダウンロード（声のモデルなど）。

export interface DownloadItem {
  id: string;
  label: string;
  bytes: number;
  /** どの単位が使うか（声のモデルは D が id と URL を決め、F が落とす） */
  owner: 'voice' | 'computer' | 'agent';
}

export type DownloadProgress = { id: string; received: number; total: number; done: boolean; error?: string };

export type OnboardingInvoke = {
  'onboarding:downloads': { req: void; res: DownloadItem[] };
  'onboarding:startDownload': { req: { id: string }; res: void };
  /** 手元にある Claude Code などを探す */
  'onboarding:detectAgents': { req: void; res: { kind: string; found: boolean; path?: string }[] };
  'onboarding:finish': { req: void; res: void };
};

export type OnboardingEvents = {
  'onboarding:progress': DownloadProgress;
};
