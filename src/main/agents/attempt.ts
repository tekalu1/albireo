import type { AgentProfile } from '@shared/agent';
import { connect } from './connections';
import { runOpenAI } from './openai';
import { AgentError, type Turn } from './turn';

// 接続・SDK 起動も初回の待ち時間に含める。道具を実行している間は通信待ちに数えない。
// 次の候補が残っているときだけ短く打ち切り、最後の候補では最初の応答を長めに待つ。
export async function attempt(agent: AgentProfile, signal: AbortSignal,
  prepare: (profile: AgentProfile, signal: AbortSignal) => Omit<Turn, 'profile' | 'key' | 'signal'>,
  initialMs = 4000) {
  const controller = new AbortController();
  const current = AbortSignal.any([signal, controller.signal]);
  let timer: NodeJS.Timeout | undefined;
  let running = 0;
  function watch(ms: number) {
    clearTimeout(timer);
    if (!running && !current.aborted) timer = setTimeout(() => controller.abort(new AgentError('net')), ms);
  }
  // SDK が中断に応じるまで待たずに切り替える。遅れて届いた本文・操作は通さない。
  const stopped = new Promise<void>((_resolve, reject) => {
    current.addEventListener('abort', () => reject(current.reason), { once: true });
  });
  async function send() {
    const connection = await connect(agent, current);
    const { kind } = connection.profile;
    current.throwIfAborted();
    const turn = prepare(connection.profile, current);
    // CLI のエージェントは起動と握手に時間がかかるので、最初の応答を長めに待つ。
    if (kind === 'antigravity' || kind === 'devin' || kind === 'grok' || kind === 'claude-code') watch(12_000);
    const run = kind === 'openai-compatible' ? runOpenAI :
      kind === 'codex' || kind === 'opencode' || kind === 'antigravity' || kind === 'devin' || kind === 'grok'
        ? (await import('./cli')).runCli : (await import('./claude')).runClaude;
    current.throwIfAborted();
    // 添付から機械的に決まる道具（content_draw）を指定したときは、結果が出るまで本文を外に出さない。
    let pending = turn.firstTool;
    await run({
      ...connection, ...turn, signal: current,
      delta(text) {
        current.throwIfAborted();
        if (!text || pending) return;
        watch(12_000);
        turn.delta(text);
      },
      async runTool(name, input) {
        current.throwIfAborted();
        running++;
        clearTimeout(timer);
        try {
          const result = await turn.runTool(name, input);
          current.throwIfAborted();
          if (pending !== name || !turn.tools.some(tool => tool.name === name) ||
              result.some(p => p.type === 'text' && p.text === 'Tool failed')) return result;
          pending = undefined;
          return result;
        } finally { running--; watch(12_000); }
      },
    });
    if (pending) throw new AgentError('tool');
  }
  try {
    current.throwIfAborted();
    watch(initialMs);
    await Promise.race([stopped, send()]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
