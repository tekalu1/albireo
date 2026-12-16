import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChatMessage } from '@shared/agent';
import { AgentError } from './turn';

let history: ChatMessage[] | undefined;
let prefix = '';
const file = () => join(app.getPath('userData'), 'thread.jsonl');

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

export function appendMessage(role: 'user' | 'assistant', text: string, via?: ChatMessage['via']): void {
  const message: ChatMessage = { id: randomUUID(), role, text, via, at: Date.now() };
  try {
    const messages = readHistory();
    appendFileSync(file(), prefix + JSON.stringify(message) + '\n');
    prefix = '';
    messages.push(message);
  } catch {
    history = undefined;
    throw new AgentError('history');
  }
}
