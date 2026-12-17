// Pleiad Agent（JavaScript で型の宣言を持たない）のうち、pleiad.ts が使う分の型
declare module 'pleiad-agent' {
  type Handler = (event: Record<string, unknown>) => void;
  export interface AgentSession {
    events: { on(type: string, handler: Handler): void; off(type: string, handler: Handler): void };
    mcpRegistry?: { close?(): Promise<void> } | null;
    /** 会話の中身（Pleiad Agent の snapshot の messages と同じ。createAgentSession の messages に渡すと続きになる） */
    messages: unknown[];
    runProviderImpl?: unknown;
    runTurn(prompt: string, options?: { runProviderImpl?: unknown }): Promise<{ error?: { code?: string; message?: string } } | undefined>;
    steer(prompt: string, options?: { clientMessageId?: string | null }): boolean;
    /** steer で預けて、まだ次の区切りで折り込まれていない頼み（先に預けた順） */
    pendingSteer?: { prompt: string; clientMessageId: string | null }[];
    abort(): boolean;
    /** 会話を詰め直す（llm-summary は runProviderImpl で要約を作る）。compacted が false なら何も変えていない */
    compact(options?: { strategy?: string; runProviderImpl?: unknown; signal?: AbortSignal }): Promise<{ compacted?: boolean } | undefined>;
  }
  export function createAgentSession(input: {
    settings: object; cwd?: string; sessionId?: string; messages?: unknown[]; wake?: boolean; mcpRegistry?: object;
  }): Promise<AgentSession>;
  export function createMessage(input: { role: string; sessionId: string; content: object[] }): unknown;
  export function primeDisplayToolAvailability(options: { settings?: object; logger?: ((line: string) => void) | null }): unknown;
}

declare module 'pleiad-agent/default-settings' {
  export const DEFAULT_SETTINGS: Record<string, any>;
}

declare module 'pleiad-agent/adapters/stdio/model.mjs' {
  export function hostProvider(options: {
    protocol: 'openai-compatible' | 'anthropic' | 'openai-chatgpt'; model: string; vision?: boolean; reasoningEffort?: string;
    request: (body: unknown, signal?: AbortSignal) => Promise<Response>;
  }): (args: Record<string, unknown>) => Promise<unknown>;
}
