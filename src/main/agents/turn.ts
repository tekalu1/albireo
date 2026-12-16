import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { DEFAULT_AGENT, fireworksIssue, type AgentProfile, type ChatMessage, type FireworksIssue } from '@shared/agent';
import type { ToolDef, ToolResult } from '@shared/tools';

export type Part = Exclude<ToolResult, string>['parts'][number];

export interface Turn {
  profile: AgentProfile;
  key: string;
  system: string;
  history: ChatMessage[];
  images: string[];
  tools: ToolDef[];
  /** 最初の推論だけ道具を指定し、結果を得てから通常の応答に戻す。 */
  firstTool?: 'required' | 'content_open' | 'content_draw';
  signal: AbortSignal;
  delta(text: string): void;
  runTool(name: string, input: unknown): Promise<Part[]>;
}

export function conversation({ history }: Turn): string {
  const previous = history.slice(0, -1).map(({ role, text }) => ({ role, text }));
  const last = history.at(-1)!.text;
  return previous.length ? `Conversation history:\n${JSON.stringify(previous)}\nLatest user message:\n${last}` : last;
}

export function modelId(model: string): string {
  // 初期版の保存値。Ultra-fast は Fireworks の /models 一覧では router。
  return model === 'accounts/fireworks/models/deepseek-v4p1-flash-1214-ultrafast' || model === 'deepseek-v4p1-flash-1214-ultrafast'
    ? DEFAULT_AGENT.model : model;
}

const imageTypes: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
};

export async function loadImage(path: string): Promise<string> {
  if (/^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(path)) return path;
  const mime = imageTypes[extname(path).toLowerCase()];
  if (!mime) throw new Error('image');
  return `data:${mime};base64,${await readFile(path, 'base64')}`;
}

export function toolParts(result: unknown): Part[] {
  if (typeof result === 'object' && result && 'parts' in result && Array.isArray(result.parts)) {
    return result.parts;
  }
  return [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result ?? null) }];
}

export class AgentError extends Error {
  constructor(readonly reason: 'noKey' | 'key' | 'model' | 'net' | 'limit' | 'tool' | 'history' | 'image' | 'notInstalled' | 'billing',
    readonly accountIssue?: FireworksIssue) {
    super('agent.error.' + (accountIssue ?? reason));
  }
}

export function checkBilling(profile: AgentProfile, status: number) {
  const issue = fireworksIssue(profile.secretRef, status);
  if (issue) throw new AgentError('billing', issue);
}

// プロセスの全文（ヘッダーや鍵を含む場合がある）は返さない。
export function cliError(value: unknown) {
  const message = JSON.stringify(value) ?? '';
  if (/\b40[13]\b|unauthorized|authentication|invalid.api.key/i.test(message)) return new AgentError('key');
  if (/\b(402|429)\b|rate.limit|quota|insufficient.credit/i.test(message)) return new AgentError('limit');
  if (/model.not.found|invalid.model|unsupported.model|unknown.model/i.test(message)) return new AgentError('model');
  return new AgentError('net');
}
