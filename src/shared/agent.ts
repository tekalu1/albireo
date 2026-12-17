// 単位 B（エージェントの実行と振り分け）の型と IPC。持ち主：単位 B。
// 裏側は bot（＝キャラの Albireo）1 つ・スレッド（会話）1 本。画面に「bot」と出さない。

/** fireworks は Claude Code ＋ Fireworks の組。直結は openai-compatible を選ぶ。 */
export type AgentKind = 'fireworks' | 'claude-code' | 'openai-compatible' | 'codex' | 'opencode' | 'antigravity' | 'devin' | 'grok';

/** CLI を使うエージェントの種類（入っているか・ログインの有無を画面に出す） */
export const CLI_KINDS = ['claude-code', 'codex', 'opencode', 'antigravity', 'devin', 'grok'] as const;

export interface AgentLoginStatus {
  loggedIn: boolean;
  /** 確かめられなかった（CLI が答えない・時間切れ）。ログインしていないとは断定しない */
  unconfirmed?: boolean;
  account?: string | null;
}

/** エージェントごとの CLI の状態。実行ファイルの場所は画面に返さない */
export interface AgentCliInfo {
  installed: boolean;
  /** 公式の 1 行の入れ方（OS で違う。無ければ省く） */
  installCommand?: string;
  installUrl?: string;
  /** ログインで使う CLI（claude-code・antigravity・devin・grok）だけ */
  login?: AgentLoginStatus;
  /** ログインのコマンド（人が端末で打つもの） */
  loginCommand?: string;
}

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
  /** カスタムの接続先の名前（画面に出す。無ければ label から作る） */
  name?: string;
  /** 振り分けの段。小さいほど速く軽い（Pleiad の RoutingLevels に倣う） */
  level: 1 | 2 | 3;
  enabled: boolean;
}

/** 登録時の既定。画面の表示は保存したモデルと Claude Code の有無から決める。 */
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

/** 403 は別のモデルなら使える可能性がある。401（鍵）や 429（一時的な制限）とは区別する。 */
export function fireworksIssue(ref: string | undefined, status: number) {
  if (ref !== DEFAULT_AGENT.secretRef) return;
  if (status === 412) return 'billing';
  if (status === 402) return 'payment';
  if (status === 403) return 'plan';
}
export type FireworksIssue = NonNullable<ReturnType<typeof fireworksIssue>>;

/** 接続先のアカウントの停止（402・403・412）。接続先によらない同じ判定。文面は {接続先} を差し込む */
export function connectionIssue(ref: string | undefined, status: number): FireworksIssue | undefined {
  if (!ref) return;
  if (status === 412) return 'billing';
  if (status === 402) return 'payment';
  if (status === 403) return 'plan';
}

export function defaultFireworks(agents: AgentProfile[]) {
  return agents.find(a => a.id === DEFAULT_AGENT.id && a.secretRef === DEFAULT_AGENT.secretRef) ?? DEFAULT_AGENT;
}

/** 登録は変えず、実行する経路を表示する。モデルの再確認や言語変更の後も同じ規則を使う。 */
export function fireworksDisplay(agent: AgentProfile, claudeInstalled: boolean, lang: 'ja' | 'en') {
  const direct = agent.kind === 'openai-compatible' || !claudeInstalled;
  const nexus = agent.model === NEXUS_MODEL;
  const modelName = nexus ? 'Nexus' : agent.model.replace(/^accounts\/fireworks\/routers\//, '');
  const provider = nexus ? 'Fireworks Nexus' : agent.model === DEFAULT_AGENT.model ? 'Fireworks Ultra-fast' : 'Fireworks';
  const label = (direct ? 'Pleiad Agent · ' : 'Claude Code · ') + provider;
  const note = claudeInstalled ? '' : lang === 'ja'
    ? 'Claude Code がないため Pleiad Agent で動かします。'
    : 'Claude Code not installed. Using Pleiad Agent.';
  return { claudeInstalled, direct, provider, label, modelName, note };
}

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
  /**
   * 人が止めた返事（途中まで）。止めたときに走っていた道具を添える。
   * 次の回の始めに、中断の記録として AI に伝える（Pleiad の core/interrupt-stops.mjs）
   */
  stopped?: { at: number; reason: 'user' | 'quit'; tools: { tool: string; target: string }[] };
  /** 頼みに付けた絵のパス（userData に残したもの）。同じ作業が続く間は、次の回にも AI に渡す */
  attachments?: string[];
}

/**
 * 作業中に足した頼み（Pleiad の途中送信）の届き方。pending は次の区切りを待っている、delivered は AI に渡った、
 * late はこの作業に間に合わず、作業の後に続けて渡す（Pleiad の chat.delivery.late）、held は止めたので保留にした
 * （次に送るか［続ける］で、先に渡す。Pleiad の中断で保留になった未送信と同じ）
 */
export interface AgentSteerEvent { id: string; state: 'pending' | 'delivered' | 'late' | 'held' }

/** 返事の流れ（ストリーム）。1 回の頼みごと（turnId）ごとに start → delta… → (tool…) → end */
export type AgentStreamEvent =
  | { type: 'start'; turnId: string; agentId: string }
  | { type: 'delta'; turnId: string; text: string }
  | { type: 'tool'; turnId: string; name: string; phase: 'start' | 'end'; summary?: string }
  /** stopped は人が止めた（途中までの返事。画面は「止めました」と［続ける］を出す） */
  | { type: 'end'; turnId: string; text: string; stopped?: true }
  | { type: 'error'; turnId: string; message: string; supplement?: string };

export type AgentInvoke = {
  'agent:send': {
    req: {
      text: string;
      via: 'voice' | 'text';
      attachments?: string[];
      /** 言い足しを含む全文で、直前の発言とその返事（応答中も含む）を置き換える。 */
      replaceLast?: boolean;
    };
    /** 作業中に送ったら止めずに足す（steer はその頼みの id。届き方は agent:steer で来る） */
    res: { turnId: string; steer?: string };
  };
  'agent:stop': { req: void; res: void };
  /** 止めた作業を続ける（Pleiad の再開。保留があれば先に渡し、無ければ「続けてください」を送る）。続けるものが無ければ null */
  'agent:resume': { req: void; res: { turnId: string } | null };
  'agent:history': { req: void; res: ChatMessage[] };
  'agent:list': { req: void; res: AgentProfile[] };
  /** 初回設定では登録前でも既定の経路を表示できる。実行ファイルの場所は返さない。 */
  'agent:fireworks': { req: void; res: ReturnType<typeof fireworksDisplay> };
  /** API キーの名前 → 週の使用率（0〜100）。週の上限または使用量が不明なら null */
  'agent:usage': { req: void; res: Record<string, number | null> };
  'agent:save': { req: AgentProfile[]; res: void };
  /**
   * 接続を試す（オンボーディングと設定の「試す」）。id は保存済みの候補。
   * agent を渡すと保存前の候補を試す（カスタムの接続先・ログインの接続先）。value は保存前の鍵
   */
  'agent:test': {
    req: { id?: string; agent?: AgentProfile; value?: string };
    res: { ok: boolean; ms?: number; message?: string; error?: 'key' | 'model' | 'net' | 'billing' | 'limit' | 'notInstalled' | 'login' };
  };
  /** CLI が入っているか・ログインしているか（エージェントの選択肢と接続先の画面） */
  'agent:cli': { req: { refresh?: boolean } | void; res: Partial<Record<AgentKind, AgentCliInfo>> };
};

export type AgentEvents = {
  'agent:stream': AgentStreamEvent;
  /** 作業中に足した頼みの届き方（画面は pending の間だけ「次の区切りで渡します」を出す） */
  'agent:steer': AgentSteerEvent;
  /** 別の候補で応答できたときも、開いている設定の状態を更新する。 */
  'agent:fireworksIssue': FireworksIssue | null;
};
