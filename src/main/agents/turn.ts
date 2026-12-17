import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { DEFAULT_AGENT, connectionIssue, type AgentProfile, type ChatMessage, type FireworksIssue } from '@shared/agent';
import type { ToolDef, ToolResult } from '@shared/tools';

export type Part = Exclude<ToolResult, string>['parts'][number];

export interface Turn {
  profile: AgentProfile;
  key: string;
  system: string;
  history: ChatMessage[];
  images: string[];
  tools: ToolDef[];
  signal: AbortSignal;
  delta(text: string): void;
  runTool(name: string, input: unknown): Promise<Part[]>;
}

/** 履歴の返事に、その回に使った道具を添える（道具を呼ばずに「やりました」と返す形を履歴から写させない） */
export function withContext(text: string, context?: string) {
  return context ? (text ? text + '\n\n' + context : context) : text;
}

export function conversation({ history }: Turn): string {
  const previous = history.slice(0, -1).map(({ role, text, context }) => ({ role, text: withContext(text, context) }));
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

// Nexus の同じ上限でも直結は 429、Anthropic 互換は 402 + "5-hour usage cap"。
// 本文はここで分類にだけ使い、返す例外に含めない。412 はアカウント停止を優先する。
const usageLimit = /(?:usage|rate)[\s_-]*(?:limit|cap)|上限/i;
const imageError = /(?:could not|cannot|unable to|failed to) (?:process|decode|read|load) (?:the |this |an? )?image|(?:invalid|unsupported)[ _-]image|画像を処理でき/i;

export function checkProviderError(profile: AgentProfile, status: number, detail = '') {
  if (status === 429 || (status !== 412 && usageLimit.test(detail))) throw new AgentError('limit');
  const issue = connectionIssue(profile.secretRef, status);
  if (issue) throw new AgentError('billing', issue);
  if (imageError.test(detail)) throw new AgentError('image');
}

export async function checkResponseError(profile: AgentProfile, response: Response) {
  const { status } = response;
  // 429 と 412 は本文を待たずに次へ進む。中継先のエラーでは本文にだけ画像の失敗理由がある。
  if ([400, 402, 403, 413, 415, 422, 502].includes(status)) {
    checkProviderError(profile, status, await response.text().catch(() => ''));
  } else {
    await response.body?.cancel();
    checkProviderError(profile, status);
  }
}

// プロセスの全文（ヘッダーや鍵を含む場合がある）は返さない。
export function cliError(value: unknown) {
  const message = JSON.stringify(value) ?? '';
  if (/\b40[13]\b|unauthorized|authentication|invalid.api.key/i.test(message)) return new AgentError('key');
  if (usageLimit.test(message) || /\b(402|429)\b|quota|insufficient.credit/i.test(message)) return new AgentError('limit');
  if (imageError.test(message)) return new AgentError('image');
  if (/model.not.found|invalid.model|unsupported.model|unknown.model/i.test(message)) return new AgentError('model');
  return new AgentError('net');
}
