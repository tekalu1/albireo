import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChatMessage } from '@shared/agent';
import { AgentError } from './turn';

let history: ChatMessage[] | undefined;
let prefix = '';
export const historyFile = () => join(app.getPath('userData'), 'thread.jsonl');
const file = historyFile;

export function readHistory(): ChatMessage[] {
  if (history) return history;
  const raw = existsSync(file()) ? readFileSync(file(), 'utf8') : '';
  // 前回の書き込み中に終了した場合も、次の行まで巻き込まない。
  prefix = raw && !raw.endsWith('\n') ? '\n' : '';
  history = [];
  for (const line of raw.split('\n')) {
    if (!line) continue;
    try {
      const message: ChatMessage = JSON.parse(line);
      if (typeof message?.text === 'string' && ['user', 'assistant'].includes(message.role)) history.push(message);
    } catch { /* 途中で切れた行だけ読み飛ばす */ }
  }
  return history;
}

export function appendMessage(role: 'user' | 'assistant', text: string, via?: ChatMessage['via'], replaceLast = false,
  stopped?: ChatMessage['stopped'], attachments?: string[], toolCalls?: ChatMessage['toolCalls']): void {
  const message: ChatMessage = { id: randomUUID(), role, text, via, at: Date.now(), ...(stopped ? { stopped } : {}),
    ...(attachments?.length ? { attachments } : {}), ...(toolCalls?.length ? { toolCalls } : {}) };
  try {
    const messages = readHistory();
    const last = role === 'user' && replaceLast ? messages.findLastIndex(m => m.role === 'user') : -1;
    if (last >= 0) {
      // 応答中なら末尾は発言だけ。返事が既に保存されていても、直前の発言からまとめて差し替える。
      const next = [...messages.slice(0, last), message];
      const path = file();
      writeFileSync(path + '.tmp', next.map(m => JSON.stringify(m)).join('\n') + '\n');
      renameSync(path + '.tmp', path);
      history = next;
    } else {
      appendFileSync(file(), prefix + JSON.stringify(message) + '\n');
      messages.push(message);
    }
    prefix = '';
  } catch {
    history = undefined;
    throw new AgentError('history');
  }
}
