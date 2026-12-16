import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { DEFAULT_AGENT, type AgentProfile, type ChatMessage } from '@shared/agent';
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
  constructor(readonly reason: 'noKey' | 'key' | 'model' | 'net' | 'limit' | 'tool' | 'history' | 'image') {
    super('agent.error.' + reason);
  }
}
