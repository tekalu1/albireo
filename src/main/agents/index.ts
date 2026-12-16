// エージェントの実行と振り分け。持ち主：単位 B。
// 今は骨組み：agent:send を受けたら「考える → 話す → 戻る」の状態だけ流し、決まった返事を返す（画面のつなぎの確かめ用）。
//
// ほかの単位（main プロセスの中）に出す口はこの 2 つだけ（形を変えるときは docs/plan.md を直してから）:
//   sendTurn(req)        … 声（D）・コンテンツの窓の書き込み（E）から 1 手を送る。画面からの agent:send と同じ道
//   subscribeStream(fn)  … 返事の流れ（start / delta / tool / end / error）を受ける。声（D）が読み上げに使う
import { randomUUID } from 'node:crypto';
import type { AgentInvoke, AgentStreamEvent, ChatMessage } from '@shared/agent';
import { setAppState } from '../app-ipc';
import { broadcast, handle } from '../ipc/handle';
import { loadSettings, saveSettings } from '../store/settings';

const history: ChatMessage[] = [];
const listeners = new Set<(e: AgentStreamEvent) => void>();

function emit(e: AgentStreamEvent): void {
  broadcast('agent:stream', e);
  for (const fn of listeners) fn(e);
}

export function subscribeStream(fn: (e: AgentStreamEvent) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function sendTurn(req: AgentInvoke['agent:send']['req']): AgentInvoke['agent:send']['res'] {
  const { text, via } = req;
  const turnId = randomUUID();
  history.push({ id: randomUUID(), role: 'user', text, via, at: Date.now() });
  // TODO(B): 振り分け → Fireworks / Claude Code を呼び、delta を流す。道具は src/main/tools/registry.ts から
  setAppState({ state: 'thinking' });
  emit({ type: 'start', turnId, agentId: 'stub' });
  const reply = `（骨組み）「${text}」を受け取りました。`;
  setTimeout(() => {
    emit({ type: 'end', turnId, text: reply });
    history.push({ id: randomUUID(), role: 'assistant', text: reply, at: Date.now() });
    setAppState({ state: 'on', where: null });
  }, 600);
  return { turnId };
}

export function registerAgent(): void {
  handle('agent:send', (req) => sendTurn(req));
  handle('agent:stop', () => setAppState({ state: 'on', where: null }));
  handle('agent:history', () => history);
  handle('agent:list', () => loadSettings().agents);
  handle('agent:save', (agents) => { saveSettings({ agents }); });
  handle('agent:test', () => ({ ok: false, message: 'not implemented' }));
}
