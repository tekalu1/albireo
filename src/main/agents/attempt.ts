import type { AgentProfile } from '@shared/agent';
import { directDesktop, operationReply } from './operation';
import { headingReply } from './browser-read';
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
  const answered = Symbol('answered');
  const stopped = new Promise<void>((resolve, reject) => {
    current.addEventListener('abort', () => current.reason === answered ? resolve() : reject(current.reason), { once: true });
  });
  async function send() {
    const connection = await connect(agent, current);
    const { kind } = connection.profile;
    current.throwIfAborted();
    const turn = prepare(connection.profile, current);
    const single = turn.firstTool === 'computer_open' || turn.firstTool === 'computer_calculate';
    const append = turn.firstTool === 'required' && turn.tools.some(t => t.name === 'computer_type') &&
      turn.tools.every(t => ['computer_windows','computer_elements','computer_type'].includes(t.name));
    const direct = directDesktop(connection.profile,turn.tools);
    if (direct) watch(12_000);
    const run = kind === 'openai-compatible' || direct ? runOpenAI :
      kind === 'codex' || kind === 'opencode' ? (await import('./cli')).runCli : (await import('./claude')).runClaude;
    current.throwIfAborted();
    // SDK や tool_choice を無視する接続先でも、実行前の「出しました」を字幕や音声に流さない。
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
          if (pending === 'browser_open' && name === pending && typeof input === 'object' && input) {
            input = { ...input, newTab: true };
          }
          const result = await turn.runTool(name, input);
          current.throwIfAborted();
          if (append && name === 'computer_type' && result[0]?.type === 'text') {
            // モデルが言い換えで改行などを補っても、実際に照合したことだけを伝える。
            const verified = result[0].text;
            if (verified === 'ok: verified original and appended text match exactly' || verified === 'ok: verified input matches exactly') {
              turn.delta(/[ぁ-んァ-ヶ一-龠]/.test(turn.history.at(-1)!.text)
                ? 'メモ帳に追記し、入力後の本文を照合しました。' : 'I appended the text in Notepad and verified the document.');
              controller.abort(answered);
            }
          }
          if ((pending !== name && pending !== 'required') || !turn.tools.some(tool => tool.name === name) ||
              result.some(p => p.type === 'text' && p.text === 'Tool failed')) return result;
          pending = undefined;
          if (single) {
            const reply = result[0]?.type === 'text' && operationReply(result[0].text,turn.history.at(-1)!.text);
            // 窓を確認できなかった結果は完了として打ち切らず、窓の一覧や待機で確かめる続きをモデルに任せる。
            if (reply) {
              turn.delta(reply);
              controller.abort(answered);
            }
          }
          if ((name === 'browser_open' || name === 'browser_snapshot') && turn.tools.every(t => t.name.startsWith('browser_')) &&
              result.length === 1 && result[0].type === 'text') {
            const heading = headingReply(turn.history.at(-1)!.text, result[0].text);
            if (heading) {
              turn.delta(heading);
              // 文字だけで答えが完結したので次の推論を送る前に止める。
              controller.abort(answered);
            }
          }
          return result;
        } finally { running--; watch(12_000); }
      },
    });
    if (pending) throw new AgentError('tool');
  }
  try {
    current.throwIfAborted();
    watch(4000);
    await Promise.race([stopped, send()]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
