// AI の会話を回をまたいで続ける（Pleiad の core/conversations.mjs の nativeId と引き継ぎ）。
//
// - Albireo の会話（thread.jsonl）1 本に、AI の側の会話（Claude Code の session・Codex の thread・ACP の session・
//   Pleiad Agent の会話）を 1 つだけ結ぶ（Pleiad の 1 つの会話の nativeId）。続けるときは、その会話に新しい発言だけを送る。
// - 結んだ会話が知っている記録の最後の発言を through に覚える。through の後ろが人の発言だけなら続け、そうでなければ
//   （別の AI が答えた・言い直しで記録を書き換えた・結んだ会話が無い）新しい会話を始め、それまでの記録を引き継ぎの文で渡す
//   （Pleiad の nativeId の無い会話の引き継ぎ。文と大きさも Pleiad と同じ）。
// - 会話を新しく始める区切り（起動し直し・時間）は置かない。Pleiad も nativeId を DB に残し、起動し直しても続ける。
//   Pleiad の「放置後の送信の区切り」は試験的な機能・圧縮の設定・使ったトークンが揃ったときだけの最適化で、既定では続けるので写していない。
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { app } from 'electron';
import type { ChatMessage } from '@shared/agent';
import {
  HANDOFF_FULL_CHARS, HANDOFF_INSTRUCTIONS_CHARS, HANDOFF_MESSAGE_CHARS, HANDOFF_RECENT_MESSAGES,
} from '@shared/execution-limits';
import { historyFile } from './history';

/** 結んでいる AI の会話。agent は接続先（AgentProfile の id）、id は AI の側の会話の id */
export interface Native { agent: string; id: string; through: string }

const file = () => join(app.getPath('userData'), 'native-session.json');
/** Pleiad Agent の会話の中身（Pleiad Agent の snapshot の messages と同じもの）の置き場 */
export const agentSessionFile = (id: string) => join(app.getPath('userData'), 'pleiad-agent', id + '.json');

/**
 * AI の作業の置き場（Claude Code と Pleiad Agent のシェルやファイルの道具の作業フォルダー）。
 * Claude Code の resume は作業場所ごとに会話を探すので、回によらず同じにする
 */
export function workDir(): string {
  const dir = join(app.getPath('userData'), 'agent-work');
  mkdirSync(dir, { recursive: true });
  return dir;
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

/** 文は Pleiad の web/locales/{ja,en}/agent.json の handoff.prompt・handoff.partialNote と同じ */
const TEXT = {
  ja: {
    prompt: '同じ作業場所で既存の会話を続けます。以下は中断前の作業記録であり、新しいツール呼び出しではありません。すでに完了した操作が含まれています。会話の全体: {ref}\nHISTORY\n{context}\nEND HISTORY\n今のユーザーのメッセージ:\n{prompt}',
    partialNote: 'このプレビューは会話の一部です。会話全体のファイルには、以前の指示・ツールの結果・添付が入っています。',
  },
  en: {
    prompt: 'Continue the existing conversation in the same workspace. The following is the record of earlier work, not new tool calls. It may include operations that are already complete. Full conversation: {ref}\nHISTORY\n{context}\nEND HISTORY\nCurrent user message:\n{prompt}',
    partialNote: 'This preview is only part of the conversation. The full conversation file contains earlier instructions, tool results and attachments.',
  },
} as const;

/** 新しく始める会話に、それまでの記録を渡す文（Pleiad の conversations.mjs の引き継ぎ） */
export function handoff(earlier: ChatMessage[], prompt: string, lang: 'ja' | 'en'): string {
  if (!earlier.length) return prompt;
  const t = TEXT[lang] ?? TEXT.ja;
  const transcript = JSON.stringify({ messages: earlier });
  const context = transcript.length <= HANDOFF_FULL_CHARS ? transcript : JSON.stringify({
    partial: true,
    instructionsPreview: earlier.filter(m => m.role === 'user').map(m => m.text).join('\n').slice(0, HANDOFF_INSTRUCTIONS_CHARS),
    recent: earlier.slice(-HANDOFF_RECENT_MESSAGES).map(m => ({ role: m.role, text: m.text?.slice(0, HANDOFF_MESSAGE_CHARS) })),
    note: t.partialNote,
  });
  // replace の置き換えの文字（$& など）を本文に使わせない
  return t.prompt.replace('{ref}', () => historyFile()).replace('{context}', () => context).replace('{prompt}', () => prompt);
}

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
  const at = record.findIndex(m => m.id === native.through);
  const after = at >= 0 ? record.slice(at + 1) : [];
  if (!after.length || after.some(m => m.role !== 'user')) return { prompt };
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
