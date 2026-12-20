import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { DEFAULT_AGENT, connectionIssue, modelRefused, type AgentProfile, type ChatMessage, type FireworksIssue } from '@shared/agent';
import type { ToolDef, ToolResult } from '@shared/tools';
import type { Steers } from './steer';

export type Part = Exclude<ToolResult, string>['parts'][number];

export interface Turn {
  profile: AgentProfile;
  key: string;
  system: string;
  /** 新しく始めるときに送る文（前の記録があれば引き継ぎの文。native.ts）と画像 */
  prompt?: string;
  images: string[];
  /**
   * 接続の試験（test-connection.ts）の形。prompt の代わりに、この最後の発言を送り、会話を残さない
   * （Claude Code の persistSession: false、Codex の ephemeral）
   */
  history?: ChatMessage[];
  /**
   * 続ける AI の会話（Pleiad の nativeId。native.ts）。prompt はその会話がまだ知らない発言、images はその添付。
   * 続けられない（記録が無い・断られた）ときは、新しく始めて上の prompt と images を送る
   */
  resume?: { id: string; prompt: string; images: string[] };
  /** 自動続行は元の会話だけで行い、新しい会話には入力を送らない。 */
  resumeOnly?: boolean;
  /** AI の会話の id が決まった（新しく始めた・続けた）。null はその会話を使えなくなった（次の回は引き継ぐ） */
  onSession?(id: string | null): void;
  /**
   * AI の側の道具（Claude Code の Bash など。Albireo の道具は runTool で数える）の始まりと終わり。id は AI の側の呼び出しの id。
   * detail は、始まりなら道具の入力、終わりなら結果の文（取れる経路だけ。引き継ぎの記録に使う）
   */
  onTool?(id: string, name: string, phase: 'start' | 'end', detail?: unknown): void;
  /** AI の会話の今の大きさ（接続先が返した、直前の要求の入力のトークン数）。離れた後の圧縮を決める（compaction.ts） */
  onContext?(tokens: number): void;
  /** 圧縮の回（compaction.ts）。本文も道具も無く終わっても誤りにしない */
  compact?: boolean;
  tools: ToolDef[];
  signal: AbortSignal;
  /** 作業中に足した頼み（次の区切りで渡す。steer.ts）。受けられない実行（CLI）は使わず、作業の後で送られる */
  steers?: Steers;
  /** 前の回を人が止めたときの中断の記録（interrupt-stops.ts）。人の発言とは別に、その前へ置く */
  note?: string;
  initialScreen?: { needed: boolean; capture?: Promise<ToolResult | undefined> };
  delta(text: string): void;
  runTool(name: string, input: unknown): Promise<ToolExecution>;
}

/** 道具の結果。parts は AI へ返す中身、isError は MCP の失敗の印 */
export interface ToolExecution {
  parts: Part[];
  isError?: boolean;
}

export class ResumeUnavailable extends Error {}

/** 新しく始めるときに送る文 */
export function promptOf(turn: Turn): string {
  if (turn.resumeOnly) throw new ResumeUnavailable();
  return turn.prompt ?? turn.history?.at(-1)?.text ?? '';
}
/** 会話を残さない回（接続の試験） */
export const ephemeralOf = (turn: Turn): boolean => turn.prompt === undefined && turn.history !== undefined;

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

/** 道具の返り値（文字列か parts）に、失敗の印を付けた形 */
export function toolExecution(result: unknown): ToolExecution {
  const failed = typeof result === 'object' && result !== null && (result as { isError?: unknown }).isError === true;
  return { parts: toolParts(result), ...(failed ? { isError: true } : {}) };
}

/**
 * reason の refused は、鍵は通っていて接続先がこのモデルを断った（応答の param が model）。アカウントの停止（billing）とは分け、
 * ほかのエージェントへ黙って移さない
 */
export class AgentError extends Error {
  constructor(readonly reason: 'noKey' | 'key' | 'model' | 'refused' | 'net' | 'limit' | 'tool' | 'history' | 'image' | 'notInstalled' | 'billing',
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
  if (modelRefused(status, detail)) throw new AgentError('refused');
  const issue = connectionIssue(profile.secretRef, status, detail);
  if (issue) throw new AgentError('billing', issue);
  if (imageError.test(detail)) throw new AgentError('image');
}

export async function checkResponseError(profile: AgentProfile, response: Response) {
  const { status } = response;
  // 429 と 412 は本文を待たずに次へ進む。中継先のエラーでは本文にだけ画像の失敗理由がある。
  // モデルを断られたか（param: model）・プランが終わったかも本文で見分ける
  if ([400, 402, 403, 404, 413, 415, 422, 502].includes(status)) {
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
