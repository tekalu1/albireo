// 単位 B（エージェントの実行と振り分け）の型と IPC。持ち主：単位 B。
// 裏側は bot（＝キャラの Albireo）1 つ・スレッド（会話）1 本。画面に「bot」と出さない。

/** fireworks は Claude Code ＋ Fireworks の組。直結は openai-compatible を選ぶ。 */
export type AgentKind = 'fireworks' | 'claude-code' | 'openai-compatible' | 'codex' | 'opencode';

/** エージェント＝エージェント・モデル・接続先の組（Pleiad の委譲の段と同じ考え） */
export interface AgentProfile {
  id: string;
  kind: AgentKind;
  label: string;
  model: string;
  /** 接続先の URL。Claude Code を Fireworks に向けるときは Anthropic 互換の URL */
  baseUrl?: string;
  /** 秘密情報の名前（src/shared/settings.ts の SecretName）。値はここに持たない */
  secretRef?: string;
  /** 振り分けの段。小さいほど速く軽い（Pleiad の RoutingLevels に倣う） */
  level: 1 | 2 | 3;
  enabled: boolean;
}

/** 既定：Fireworks の Ultra-fast（デモはずっとこれ） */
export const DEFAULT_AGENT: AgentProfile = {
  id: 'fireworks-ultrafast',
  kind: 'fireworks',
  label: 'Claude Code · Fireworks Ultra-fast',
  model: 'accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast',
  baseUrl: 'https://api.fireworks.ai/inference/v1',
  secretRef: 'FIREWORKS_API_KEY',
  level: 1,
  enabled: true,
};

export const NEXUS_MODEL = 'accounts/fireworks/routers/nexus';

/** 鍵が通った後、Fireworks の既定モデルだけが拒否されたら一度だけ Nexus を試す。 */
export async function probeModel(ref: string | undefined, model: string, request: (model: string) => Promise<number>) {
  let status = await request(model);
  if (status === 403 && ref === DEFAULT_AGENT.secretRef && model === DEFAULT_AGENT.model) {
    model = NEXUS_MODEL;
    status = await request(model);
  }
  return { status, model };
}

export type Role = 'user' | 'assistant' | 'tool' | 'system';
export interface ChatMessage {
  id: string;
  role: Role;
  text: string;
  /** 声で来たか、文字で来たか */
  via?: 'voice' | 'text';
  at: number;
}

/** 返事の流れ（ストリーム）。1 回の頼みごと（turnId）ごとに start → delta… → (tool…) → end */
export type AgentStreamEvent =
  | { type: 'start'; turnId: string; agentId: string }
  | { type: 'delta'; turnId: string; text: string }
  | { type: 'tool'; turnId: string; name: string; phase: 'start' | 'end'; summary?: string }
  | { type: 'end'; turnId: string; text: string }
  | { type: 'error'; turnId: string; message: string };

export type AgentInvoke = {
  'agent:send': { req: { text: string; via: 'voice' | 'text'; attachments?: string[] }; res: { turnId: string } };
  'agent:stop': { req: void; res: void };
  'agent:history': { req: void; res: ChatMessage[] };
  'agent:list': { req: void; res: AgentProfile[] };
  /** API キーの名前 → 週の使用率（0〜100）。週の上限または使用量が不明なら null */
  'agent:usage': { req: void; res: Record<string, number | null> };
  'agent:save': { req: AgentProfile[]; res: void };
  /** 接続を試す（オンボーディングと設定の「試す」） */
  'agent:test': { req: { id: string }; res: { ok: boolean; ms?: number; message?: string; error?: 'key' | 'model' | 'net' } };
};

export type AgentEvents = {
  'agent:stream': AgentStreamEvent;
};
