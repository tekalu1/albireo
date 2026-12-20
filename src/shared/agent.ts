// 単位 B（エージェントの実行と振り分け）の型と IPC。持ち主：単位 B。
// 裏側は bot（＝キャラの Albireo）1 つ・スレッド（会話）1 本。画面に「bot」と出さない。

import type { SpeechPoint, SpeechTone } from './speech-tone';

/**
 * openai-compatible は Pleiad Agent（API のキーで使う接続先：Fireworks・OpenRouter・OpenAI・Anthropic・カスタム）。
 * ほかは CLI のエージェントで、接続先を選ばなければその PC のログインを使う。
 */
export type AgentKind = 'claude-code' | 'openai-compatible' | 'codex' | 'copilot' | 'opencode' | 'antigravity' | 'devin' | 'grok';

/** CLI を使うエージェントの種類（入っているか・ログインの有無を画面に出す） */
export const CLI_KINDS = ['claude-code', 'codex', 'copilot', 'opencode', 'antigravity', 'devin', 'grok'] as const;

export interface AgentLoginStatus {
  loggedIn: boolean;
  /** 確かめられなかった（CLI が答えない・時間切れ）。ログインしていないとは断定しない */
  unconfirmed?: boolean;
  /** ログインの有効期限が切れている（ログインし直す） */
  expired?: boolean;
  account?: string | null;
}

/** エージェントごとの CLI の状態。実行ファイルの場所は画面に返さない */
export interface AgentCliInfo {
  installed: boolean;
  /** 公式の 1 行の入れ方（OS で違う。無ければ省く） */
  installCommand?: string;
  installUrl?: string;
  /** ログインの状態（CLI のエージェントすべて） */
  login?: AgentLoginStatus;
  /** ログインのコマンド（人が端末で打つもの。画面の［ログイン］で始められないときの控え） */
  loginCommand?: string;
}

/** エージェント＝エージェント・モデル・接続先の組（Pleiad の委譲の段と同じ考え） */
export interface AgentProfile {
  id: string;
  kind: AgentKind;
  label: string;
  model: string;
  /** 接続先の URL（組み込みの接続先は API_PROVIDERS の URL） */
  baseUrl?: string;
  /** 秘密情報の名前（src/shared/settings.ts の SecretName）。値はここに持たない */
  secretRef?: string;
  /** カスタムの接続先の名前（画面に出す。無ければ label から作る） */
  name?: string;
  /** 振り分けの段。小さいほど速く軽い（Pleiad の RoutingLevels に倣う） */
  level: 1 | 2 | 3;
  enabled: boolean;
}

/** 接続先で使える API と、モデルを選ばなかったときの値。画面と実行で共用する。 */
type ApiShape = 'messages' | 'responses' | 'chat';
const shapes: Partial<Record<AgentKind, readonly ApiShape[]>> = {
  'claude-code': ['messages'], codex: ['responses'], opencode: ['chat'], grok: ['chat'],
  copilot: ['chat', 'messages', 'responses'],
};
const presets: Record<string, Partial<Record<ApiShape, string>>> = {
  FIREWORKS_API_KEY: { messages: 'auto', responses: 'auto', chat: 'auto' },
  OPENROUTER_API_KEY: { messages: 'anthropic/claude-sonnet-5-5', responses: 'openai/gpt-5.5', chat: 'anthropic/claude-sonnet-5-5' },
  OPENAI_API_KEY: { responses: 'gpt-5.5', chat: 'gpt-5.5' },
  ANTHROPIC_API_KEY: { messages: 'claude-opus-5-5' },
};

export function shapeOf({ kind, secretRef }: Pick<AgentProfile, 'kind' | 'secretRef'>) {
  const preset = secretRef && presets[secretRef];
  return shapes[kind]?.find(shape => !preset || preset[shape]);
}

export function endpointModel(profile: AgentProfile): string {
  const shape = shapeOf(profile);
  return profile.model.trim() || (shape && profile.secretRef && presets[profile.secretRef]?.[shape]) || 'auto';
}

/** 登録時の既定（Pleiad Agent · Fireworks）。Claude Code の有無で差し替えない */
export const DEFAULT_AGENT: AgentProfile = {
  id: 'fireworks-ultrafast',
  kind: 'openai-compatible',
  label: 'Pleiad Agent · Fireworks',
  model: 'accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast',
  baseUrl: 'https://api.fireworks.ai/inference/v1',
  secretRef: 'FIREWORKS_API_KEY',
  level: 1,
  enabled: true,
};

export const NEXUS_MODEL = 'accounts/fireworks/routers/nexus';

/**
 * Pleiad Agent の組み込みの接続先（鍵の名前 → 画面の名前・URL）。どれも OpenAI 互換の口（<baseUrl>/chat/completions・/models）で使う。
 * Anthropic も OpenAI 互換の口（Authorization: Bearer を受ける）。ここに無い鍵の名前はカスタムの接続先。
 * models は既定のモデルの候補（前から試し、接続先がそのモデルを断ったら次へ）。同じ接続先でも鍵によって使えるモデルが
 * 違うことがある（Fireworks の従量のキーは明示のモデル、Nexus のプランのキーは Nexus の router だけ）
 */
export const API_PROVIDERS: Readonly<Record<string, { name: string; baseUrl: string; models?: readonly string[] }>> = {
  FIREWORKS_API_KEY: { name: 'Fireworks', baseUrl: 'https://api.fireworks.ai/inference/v1', models: [DEFAULT_AGENT.model, NEXUS_MODEL] },
  OPENROUTER_API_KEY: { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
  OPENAI_API_KEY: { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  ANTHROPIC_API_KEY: { name: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1' },
};

/** 接続先の既定のモデルの候補（無ければ空） */
export function defaultModels(ref: string | undefined): readonly string[] {
  return (ref && API_PROVIDERS[ref]?.models) || [];
}

/** 既定のモデルか（空、または接続先の既定の候補のどれか。どれを使うかは鍵で決まる） */
export function isDefaultModel(ref: string | undefined, model: string): boolean {
  const m = model.trim();
  return !m || defaultModels(ref).includes(m);
}

/** 接続先の誤りの本文（OpenAI 互換の { error: { param, code, message } }）。読めなければ空 */
export function providerError(body: string): { param?: string; code?: string; message?: string } {
  try {
    const parsed = JSON.parse(body) as { error?: unknown };
    const error = parsed && typeof parsed === 'object' && parsed.error && typeof parsed.error === 'object' ? parsed.error : parsed;
    const { param, code, message } = error as Record<string, unknown>;
    const text = (v: unknown) => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : undefined;
    return { param: text(param), code: text(code), message: text(message) };
  } catch { return {}; }
}

/** 接続先がこのモデルを断った（鍵は通っていて、このキーではこのモデルを使えない）。アカウントの停止とは分ける */
export function modelRefused(status: number, body: string): boolean {
  return status >= 400 && status < 500 && status !== 401 && status !== 429 && providerError(body).param === 'model';
}

/**
 * 接続先のアカウントの停止（402・403・412）。接続先によらない同じ判定。文面は {接続先} を差し込む。
 * 本文がモデルを指す誤り（param: model）は停止ではない（modelRefused）。402 でプランが終わったと書いてあれば ended
 */
export function connectionIssue(ref: string | undefined, status: number, body = ''): FireworksIssue | undefined {
  if (!ref || modelRefused(status, body)) return;
  if (status === 412) return 'billing';
  if (status === 402) return /\b(?:plan|subscription)\b[^.]*\b(?:ended|expired|cancel(?:l)?ed)\b/i.test(providerError(body).message ?? '') ? 'ended' : 'payment';
  if (status === 403) return 'plan';
}
export type FireworksIssue = 'billing' | 'payment' | 'plan' | 'ended';

export function defaultFireworks(agents: AgentProfile[]) {
  return agents.find(a => a.id === DEFAULT_AGENT.id && a.secretRef === DEFAULT_AGENT.secretRef) ?? DEFAULT_AGENT;
}

/** 画面に出すモデルの名前。既定のモデルは null */
export function modelLabel(agent: Pick<AgentProfile, 'kind' | 'model' | 'secretRef'>): string | null {
  const m = agent.model.trim();
  // CLI は空のときだけ presets を使うので、Pleiad Agent の既定候補も明示したモデルとして残す。
  if (isDefaultModel(agent.kind === 'openai-compatible' ? agent.secretRef : undefined, m)) return null;
  return m.replace(/^accounts\/fireworks\/(?:routers|models)\//, '');
}

/** 同じ組か（エージェント・接続先・モデル）。並びに同じ組を 2 つ置かない */
export function sameEntry(a: AgentProfile, b: AgentProfile): boolean {
  const conn = (p: AgentProfile) => p.kind === 'openai-compatible' || p.secretRef || p.baseUrl
    ? `${p.secretRef ?? ''}|${(p.baseUrl ?? '').replace(/\/+$/, '')}` : '';
  const model = (p: AgentProfile) => modelLabel(p) ?? '';
  return a.kind === b.kind && conn(a) === conn(b) && model(a) === model(b);
}

/**
 * モデルに小さい要求を送って確かめる。既定のモデルなら first から候補を順に試し、接続先がモデルを断ったら次へ進む
 * （どの鍵かで分けず、通ったものを返す）。明示のモデルはそれだけを試す。
 */
export async function probeModel(ref: string | undefined, model: string,
  request: (model: string) => Promise<{ status: number; body: string }>, first = model) {
  const all = defaultModels(ref);
  const candidates = isDefaultModel(ref, model) && all.length ? [...new Set([first, ...all])].filter(m => all.includes(m)) : [model];
  let result = { status: 0, body: '', model };
  for (const candidate of candidates) {
    result = { ...await request(candidate), model: candidate };
    if (!modelRefused(result.status, result.body)) break;
  }
  return result;
}

export type Role = 'user' | 'assistant' | 'tool' | 'system';
export type StopSource = 'button' | 'star' | 'bubble' | 'notice' | 'shortcut' | 'escape' | 'voice' | 'off' | 'quit' | 'agent';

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
  stopped?: { at: number; reason: 'user' | 'quit' | 'redirect'; source?: StopSource; shellActive?: boolean; tools: { tool: string; target: string; jobId?: string }[] };
  /** 頼みに付けた絵のパス（userData に残したもの）。同じ作業が続く間は、次の回にも AI に渡す */
  attachments?: string[];
  /**
   * 返事の回で呼んだ道具と、始まり（at）・終わり（endAt）の時刻（ms）。Pleiad の発言の toolCalls（name・input・result.text・at・endAt）と同じ形。
   * 終わりは結果が返ったときだけ付く（止めた回の走っていた道具には無い）。input と result は、エージェントを替えたときの引き継ぎ
   * （src/pleiad/core/context-rebuild.mjs の索引と直近のやりとり）に使う分だけを短くして残す（src/main/agents/native.ts の toolInput・toolResult）
   */
  toolCalls?: { name: string; at: number; endAt?: number; input?: unknown; result?: { text: string; isError?: boolean } }[];
}

/** 作業中に足した頼みを渡したか、停止で保留したか */
export interface AgentSteerEvent { id: string; state: 'delivered' | 'held' }

/** 返事の流れ（ストリーム）。1 回の頼みごと（turnId）ごとに start → delta… → (tool…) → end */
export type AgentStreamEvent =
  | { type: 'start'; turnId: string; agentId: string }
  /** text は調子の印（[[tone:…]]）を剥がした本文。tone は、text の頭の直前に印があった（ここからの文の調子。@shared/speech-tone） */
  // point は、text の頭の直前に指差しの印（[[point:N]]）があった（ここから話す文は N 番目の印の所。text は空のこともある）
  | { type: 'delta'; turnId: string; text: string; tone?: SpeechTone; point?: SpeechPoint }
  | { type: 'tool'; turnId: string; name: string; phase: 'start' | 'end'; summary?: string }
  /** stopped は人が止めた（途中までの返事。画面は「止めました」と［続ける］を出す） */
  // tone は返事の全体の調子（最後の文が ask なら ask、そうでなければ alert ＞ highlight ＞ normal）
  | { type: 'end'; turnId: string; text: string; stopped?: true; tone?: SpeechTone }
  | { type: 'error'; turnId: string; message: string; supplement?: string }
  /** 人の発言が走っている回に足された（Pleiad の userMessage）。画面には送らず、読み上げだけが受ける */
  | { type: 'user'; turnId: string };

export type AgentInvoke = {
  'agent:send': {
    req: {
      text: string;
      via: 'voice' | 'text';
      attachments?: string[];
    };
    /** 作業中に送ったら今の応答を取り消して送り直す（steer はその頼みの id。届き方は agent:steer で来る） */
    res: { turnId: string; steer?: string };
  };
  'agent:stop': { req: void; res: void };
  /** 止めた作業を続ける（Pleiad の再開。保留があれば先に渡し、無ければ「続けてください」を送る）。続けるものが無ければ null */
  'agent:resume': { req: void; res: { turnId: string } | null };
  'agent:history': { req: void; res: ChatMessage[] };
  'agent:list': { req: void; res: AgentProfile[] };
  /**
   * モデルの一覧（選ぶ欄）。Pleiad Agent は接続先の /v1/models、Codex は app-server の model/list、
   * Antigravity は agy models、Copilot は ACP の session/new が返す configOptions。読めないとき・一覧を持たないエージェントは null（画面は ID を打つ）。
   * value は保存前の鍵（キーを打った直後に一覧を読む）
   */
  'agent:models': { req: { agent: AgentProfile; value?: string }; res: { models: string[] | null } };
  /**
   * ログインを始める（Pleiad の［ログイン］）。ブラウザーや端末でログインが済むまで待って返す。
   * cancel で待つのをやめる。返った後の状態は agent:cli（refresh）で読む
   */
  'agent:login': { req: { kind: AgentKind; cancel?: boolean }; res: { ok: boolean; error?: 'notInstalled' | 'cancelled' | 'failed' | 'unsupported' } };
  /** API キーの名前 → 週の使用率（0〜100）。週の上限または使用量が不明なら null */
  'agent:usage': { req: void | { current: true }; res: Record<string, number | null> };
  'agent:save': { req: AgentProfile[]; res: void };
  /**
   * 接続を試す（オンボーディングと設定の「試す」）。id は保存済みの候補。
   * agent を渡すと保存前の候補を試す（カスタムの接続先・ログインの接続先）。value は保存前の鍵
   */
  'agent:test': {
    req: { id?: string; agent?: AgentProfile; value?: string };
    res: { ok: boolean; ms?: number; message?: string; error?: 'key' | 'model' | 'net' | 'billing' | 'limit' | 'notInstalled' | 'login' | 'shape' };
  };
  /**
   * CLI が入っているか・ログインしているか（エージェントの選ぶ欄と状態の行）。
   * kind を渡すとその CLI だけを調べる（画面は CLI ごとに受け取り、遅い 1 つに全部を待たせない）
   */
  'agent:cli': { req: { refresh?: boolean; kind?: AgentKind } | void; res: Partial<Record<AgentKind, AgentCliInfo>> };
};

export type AgentEvents = {
  'agent:stream': AgentStreamEvent;
  /** 作業中に足した頼みの届き方 */
  'agent:steer': AgentSteerEvent;
  /** 別の候補で応答できたときも、開いている設定の状態を更新する。 */
  'agent:fireworksIssue': FireworksIssue | null;
};
