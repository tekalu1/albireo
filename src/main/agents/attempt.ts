import type { AgentProfile } from '@shared/agent';
import { connect } from './connections';
import { runOpenAI } from './openai';
import { AgentError, type Turn } from './turn';

// 接続・SDK 起動も初回の待ち時間に含める。道具を実行している間は通信待ちに数えない。
export async function attempt(agent: AgentProfile, signal: AbortSignal,
  prepare: (profile: AgentProfile, signal: AbortSignal) => Omit<Turn, 'profile' | 'key' | 'signal'>) {
  const controller = new AbortController();
  const current = AbortSignal.any([signal, controller.signal]);
  let timer: NodeJS.Timeout | undefined;
  let running = 0;
  function watch(ms: number) {
    clearTimeout(timer);
    if (!running && !current.aborted) timer = setTimeout(() => controller.abort(new AgentError('net')), ms);
  }
  // SDK が中断に応じるまで待たずに切り替える。遅れて届いた本文・操作は通さない。
  const aborted = new Promise<never>((_, reject) => {
    current.addEventListener('abort', () => reject(current.reason), { once: true });
  });
  async function send() {
    const connection = await connect(agent, current);
    const { kind } = connection.profile;
    const run = kind === 'openai-compatible' ? runOpenAI :
      kind === 'codex' || kind === 'opencode' ? (await import('./cli')).runCli : (await import('./claude')).runClaude;
    current.throwIfAborted();
    const turn = prepare(connection.profile, current);
    await run({
      ...connection, ...turn, signal: current,
      delta(text) {
        current.throwIfAborted();
        if (!text) return;
        watch(12_000);
        turn.delta(text);
      },
      async runTool(name, input) {
        current.throwIfAborted();
        running++;
        clearTimeout(timer);
        try { return await turn.runTool(name, input); }
        finally { running--; watch(12_000); }
      },
    });
  }
  try {
    current.throwIfAborted();
    watch(4000);
    await Promise.race([aborted, send()]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
