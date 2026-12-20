// AI の会話を回をまたいで続ける（Pleiad の core/conversations.mjs の nativeId と引き継ぎ）。
//
// - Albireo の会話（thread.jsonl）1 本に、AI の側の会話（Claude Code の session・Codex の thread・ACP の session・
//   Pleiad Agent の会話）を 1 つだけ結ぶ（Pleiad の 1 つの会話の nativeId）。続けるときは、その会話に新しい発言だけを送る。
//   道具の呼び出しと結果も、その会話（Claude Code の transcript・Pleiad Agent の messages）に残っている。
// - 結んだ会話が知っている記録の最後の発言を through に覚える。through の後ろが人の発言だけなら続け、そうでなければ
//   （別の AI が答えた・結んだ会話が無い）新しい会話を始め、それまでの記録を引き継ぎの文で渡す。
//   引き継ぎは Pleiad の「会話の区切りで、記録から組み立て直す」（src/pleiad/core/context-rebuild.mjs の写し）で作る。
//   要約は AI に頼まず、人の発言・索引（ファイル・コマンド）・直近のやりとり（道具の結果ごと）に畳む。
//   続けている間も、結んだ会話の文脈が BOT_REBUILD_TOKENS 以上なら続けず、同じ引き継ぎで新しく始める（Pleiad の bot の 'threshold'。plan）。
// - 会話を新しく始める区切り（起動し直し・時間）は置かない。Pleiad も nativeId を DB に残し、起動し直しても続ける。
//   長くなった会話は、離れた後に圧縮する（compaction.ts。Pleiad の放置の圧縮）。Pleiad の「放置後の送信で組み立て直す」は
//   試験的な機能で既定は切ってあるので写していない。
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { app } from 'electron';
import type { ChatMessage } from '@shared/agent';
import { BOT_REBUILD_TOKENS, HANDOFF_INPUT_CHARS } from '@shared/execution-limits';
import { buildRebuildPackage, rebuildTrigger, REBUILD_LIMITS } from '../../pleiad/core/context-rebuild.mjs';
import { agentT } from '../../pleiad/core/i18n.mjs';
import { historyFile } from './history';
import { loadSettings } from '../store/settings';

/**
 * 結んでいる AI の会話。agent は接続先（AgentProfile の id）、id は AI の側の会話の id。
 * tokens はその会話の直前の要求の文脈の大きさ（接続先が返したトークン数。離れた後の圧縮を決める。compaction.ts）
 */
export interface Native { agent: string; id: string; through: string; tokens?: number; workspace?: string }

const file = () => join(app.getPath('userData'), 'native-session.json');
/** Pleiad Agent の会話の中身（Pleiad Agent の snapshot の messages と同じもの）の置き場 */
export const agentSessionFile = (id: string) => join(app.getPath('userData'), 'pleiad-agent', id + '.json');

/**
 * AI の作業の置き場（Claude Code と Pleiad Agent のシェルやファイルの道具の作業フォルダー）。
 * Claude Code の resume は作業場所ごとに会話を探すので、回によらず同じにする
 */
function defaultWorkDir(): string {
  let base = homedir();
  try { base = app.getPath('userData'); } catch { return homedir(); }
  const dir = join(base, 'agent-work');
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function workDir(): string {
  let saved: string | undefined;
  try { saved = loadSettings().workspace?.path; } catch { /* Electron の無い試験では保存を読まない */ }
  if (saved) {
    try { if (statSync(saved).isDirectory()) return saved; } catch { /* 消えた場所には移らず既定へ戻す */ }
  }
  return defaultWorkDir();
}

let cached: Native | null | undefined;

export function readNative(): Native | null {
  if (cached !== undefined) return cached;
  let value: Native | null = null;
  try {
    const read = JSON.parse(readFileSync(file(), 'utf8'));
    if (typeof read?.agent === 'string' && typeof read.id === 'string' && typeof read.through === 'string') value = read;
  } catch { /* 無い・読めなければ結ばない */ }
  cached = value;
  return value;
}

/** 結ぶ会話を替える。null は結ばない（次の回は新しく始めて引き継ぐ）。前の会話の Pleiad Agent の中身は消す */
export function saveNative(next: Native | null): void {
  const previous = readNative();
  cached = next;
  try {
    if (next) {
      mkdirSync(dirname(file()), { recursive: true });
      writeFileSync(file() + '.tmp', JSON.stringify(next));
      renameSync(file() + '.tmp', file());
    } else rmSync(file(), { force: true });
    if (previous && previous.id !== next?.id) rmSync(agentSessionFile(previous.id), { force: true });
  } catch { /* 保存できなくても回は止めない（次の回は覚えている分で決める） */ }
}

/**
 * 新しく始める会話に、それまでの記録を渡す文（Pleiad の conversations.mjs の引き継ぎ。文は handoff.prompt）。
 * 中身は記録から組み立て直したもの（context-rebuild.mjs）。会話の全体（ref）は thread.jsonl
 */
export function handoff(earlier: ChatMessage[], prompt: string, lang: 'ja' | 'en'): string {
  if (!earlier.length) return prompt;
  const ref = historyFile();
  const { context } = buildRebuildPackage({ messages: earlier, ref, locale: lang });
  return agentT(lang, 'handoff.prompt', { ref, context, prompt });
}

/**
 * 道具の入力のうち、引き継ぎ（context-rebuild.mjs）が読む分だけを残す。文字はそれぞれ
 * 索引がコマンドを 1 行にする長さ（context-rebuild.mjs の oneLine(command, 400)）までにする
 */
const INPUT_CHARS = 400;
const clip = (text: string, max: number) => text.length <= max ? text : text.slice(0, max - 1) + '…';
export function toolInput(input: unknown): Record<string, unknown> | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const numbers = (v: unknown): v is number[] => Array.isArray(v) && v.every(Number.isFinite);
  const entries = Object.entries(input);
  const kept = Object.fromEntries(entries.filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v) || numbers(v))
    .map(([k, v]) => [k, typeof v === 'string' ? clip(v, INPUT_CHARS) : v]));
  // 座標や題を先に確保し、残りに入る点だけを軌跡の先頭から残す。
  for (const [key, value] of entries) {
    if (!Array.isArray(value) || !value.length || !value.every(numbers)) continue;
    const points: number[][] = [];
    let size = JSON.stringify({ ...kept, [key]: points }).length;
    for (const point of value) {
      size += JSON.stringify(point).length + (points.length ? 1 : 0);
      if (size > HANDOFF_INPUT_CHARS) break;
      points.push(point);
    }
    if (points.length) kept[key] = points;
  }
  return Object.keys(kept).length ? kept : undefined;
}
/** 道具の結果の文を、引き継ぎの直近のやりとりに載る長さ（REBUILD_LIMITS.toolResultChars）までにする */
export const toolResult = (text: string): { text: string } => ({ text: clip(text, REBUILD_LIMITS.toolResultChars) });

/** 回の始めに決める送り方 */
export interface Plan {
  /** 続ける会話（無ければ新しく始める）。prompt は結んだ会話がまだ知らない発言、attachments はその添付 */
  resume?: { id: string; prompt: string; attachments: string[] };
  /** 新しく始めるときに送る文（前の記録があれば引き継ぎの文） */
  prompt: string;
}

const texts = (messages: ChatMessage[]) => messages.map(m => m.text).filter(Boolean).join('\n\n');

/**
 * record はこの回の発言まで足した記録、fresh はそのうちこの回の新しい発言の数。
 * 結んだ会話が同じ接続先で、その後ろが人の発言だけなら続ける
 */
export function plan(agent: string, record: ChatMessage[], fresh: number, lang: 'ja' | 'en'): Plan {
  const split = Math.max(0, record.length - fresh);
  const prompt = handoff(record.slice(0, split), texts(record.slice(split)), lang);
  const native = readNative();
  if (!native || native.agent !== agent) return { prompt };
  // Claude Code の resume は作業場所ごとに会話を探す。結んだ会話の作業場所と今の作業場所が違えば続けず、記録から組み立て直す
  if ((native.workspace ?? defaultWorkDir()) !== workDir()) return { prompt };
  const at = record.findIndex(m => m.id === native.through);
  const after = at >= 0 ? record.slice(at + 1) : [];
  if (!after.length || after.some(m => m.role !== 'user')) return { prompt };
  // 結んだ会話の文脈が組み立て直しの位置を超えていたら、続けずに記録から組み立て直す（Pleiad の bot の 'threshold'。
  // Pleiad の maybeRebuildForSend が回の頭で rebuildTrigger を確かめるのと同じ）。prompt は上で作った引き継ぎの文
  if (rebuildTrigger({ bot: true, usedTokens: native.tokens, minTokens: BOT_REBUILD_TOKENS })) return { prompt };
  return { prompt, resume: { id: native.id, prompt: texts(after), attachments: after.flatMap(m => m.attachments ?? []) } };
}

/** Pleiad Agent の会話の中身を読む。無い・読めなければ null（新しく始めて引き継ぐ） */
export function readAgentSession(id: string): unknown[] | null {
  try {
    if (!existsSync(agentSessionFile(id))) return null;
    const messages = JSON.parse(readFileSync(agentSessionFile(id), 'utf8'));
    return Array.isArray(messages) && messages.length ? messages : null;
  } catch { return null; }
}

export function writeAgentSession(id: string, messages: unknown[]): void {
  const path = agentSessionFile(id);
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path + '.tmp', JSON.stringify(messages));
    renameSync(path + '.tmp', path);
  } catch { /* 保存できなければ、次の回は新しく始めて引き継ぐ */ }
}
