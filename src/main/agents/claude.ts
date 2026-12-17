import { Worker } from 'node:worker_threads';
import {
  createSdkMcpServer, query, startup, tool,
  type Options, type SDKUserMessage, type WarmQuery, type SpawnOptions, type SpawnedProcess,
} from '@anthropic-ai/claude-agent-sdk';
import workerPath from './claude-spawn.ts?modulePath';
import { z } from 'zod';
import { noteUsage } from './connections';
import { findClaude } from './claude-path';
import { AgentError, checkProviderError, conversation, modelId, type Turn } from './turn';
import { computerShellEnv, SERVER_NAME } from '../computer';

type Setup = Pick<Turn, 'profile' | 'key' | 'system' | 'tools'>;

function environment(turn: Setup) {
  // Pleiad の claudeCompatVars と同様、別の接続先の認証や追加ヘッダーを混ぜない。
  const env: NodeJS.ProcessEnv = {};
  for (const name of ['PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SystemRoot', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR', 'LANG']) {
    env[name] = process.env[name];
  }
  // ブラウザー: Claude Code の Bash から agent-browser を呼べるよう、接続先と PATH を渡す（Pleiad と同じ形）
  Object.assign(env, computerShellEnv() ?? {});
  if (!turn.profile.baseUrl && !turn.key) return env;
  const model = modelId(turn.profile.model);
  const native = turn.profile.secretRef === 'ANTHROPIC_API_KEY';
  return {
    ...env,
    ANTHROPIC_BASE_URL: turn.profile.baseUrl?.replace(/\/(v1\/?)?$/, ''),
    ANTHROPIC_AUTH_TOKEN: native ? '' : turn.key,
    ANTHROPIC_API_KEY: native ? turn.key : '',
    CLAUDE_CODE_OAUTH_TOKEN: '',
    ANTHROPIC_MODEL: model,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
    ANTHROPIC_DEFAULT_SONNET_MODEL: model,
    ANTHROPIC_DEFAULT_OPUS_MODEL: model,
    CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_ATTRIBUTION_HEADER: '0',
    CLAUDE_CODE_DISABLE_THINKING: '1',
    CLAUDE_CODE_EFFORT_LEVEL: 'unset',
    MAX_RETRIES: '0',
  };
}

async function* prompt(turn: Turn): AsyncGenerator<SDKUserMessage> {
  const live = turn.profile.kind === 'fireworks' && turn.history.at(-1)?.via === 'voice';
  const text = (live ? '[Voice]\n' : '') + conversation(turn);
  const images = turn.images.map(url => {
    const [header, data] = url.split(',');
    const media_type = header.slice(5, -7) as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
    return { type: 'image' as const, source: { type: 'base64' as const, media_type, data } };
  });
  // 中断の後に添える文（interrupt-stops.ts）は、人の発言とは別の text ブロックにして前に置く（Pleiad の claude.mjs と同じ）
  const note = turn.note ? [{ type: 'text' as const, text: turn.note }] : [];
  yield {
    type: 'user', parent_tool_use_id: null, client_composed: true,
    message: { role: 'user', content: [...note, { type: 'text', text }, ...images] },
  };
  // 作業中に足した頼み（steer.ts）。priority "next" で流すと、次のツール結果の区切りで今のターンに折り込まれる
  // （Pleiad の openSteer。uuid は毎回新しく振り、replay の echo と突き合わせる）
  if (!turn.steers) return;
  for await (const item of turn.steers.stream()) {
    yield {
      type: 'user', parent_tool_use_id: null, uuid: item.uuid as `${string}-${string}-${string}-${string}-${string}`, priority: 'next',
      message: { role: 'user', content: (item.via === 'voice' && live ? '[Voice]\n' : '') + item.text },
    };
  }
}

function toolServer(definitions: Turn['tools'], runTool: Turn['runTool']) {
  const tools = definitions.map(({ name, description, inputSchema }) => {
    const schema = z.fromJSONSchema(inputSchema);
    if (!(schema instanceof z.ZodObject)) throw new AgentError('tool');
    return tool(name, description, schema.shape, async input => {
      const parts = await runTool(name, input);
      return {
        content: parts.map(part => part.type === 'text' ? part : {
          type: 'image' as const, mimeType: part.mime, data: part.base64,
        }),
      };
    });
  });
  return createSdkMcpServer({ name: SERVER_NAME, tools });
}

function spawnInWorker({ command, args, cwd, env, signal }: SpawnOptions): SpawnedProcess {
  const worker = new Worker(workerPath, {
    workerData: { command, args, cwd, env }, stdin: true, stdout: true, env: {},
  });
  const proc = Object.assign(worker, {
    exitCode: null as number | null, killed: false,
    kill(sig: NodeJS.Signals): boolean {
      if (proc.exitCode !== null) return false;
      proc.killed = true;
      worker.postMessage(sig);
      return true;
    },
  });
  const stop = () => proc.kill('SIGTERM');
  signal.addEventListener('abort', stop, { once: true });
  worker.once('exit', code => {
    proc.exitCode = code;
    signal.removeEventListener('abort', stop);
  });
  return proc as SpawnedProcess;
}

function options(setup: Setup, abortController: AbortController, runTool: Turn['runTool']): Options {
  const pathToClaudeCodeExecutable = findClaude();
  if (!pathToClaudeCodeExecutable) throw new AgentError('notInstalled');
  return {
    pathToClaudeCodeExecutable,
    model: modelId(setup.profile.model) || undefined,
    env: environment(setup), abortController,
    spawnClaudeCodeProcess: process.platform === 'win32' ? spawnInWorker : undefined,
    systemPrompt: setup.system, settingSources: [], persistSession: false,
    includePartialMessages: true, thinking: { type: 'disabled' },
    // Claude Code 標準の道具（シェル・ファイル・検索・Web 取得など）を全部使い、承認は常に通す。
    // Albireo の道具は MCP サーバーとして足す。
    tools: { type: 'preset', preset: 'claude_code' }, strictMcpConfig: true,
    permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true,
    mcpServers: setup.tools.length ? { [SERVER_NAME]: toolServer(setup.tools, runTool) } : {},
    // 途中送信が折り込まれた瞬間を、isReplay の user の echo で知る（Pleiad の claude.mjs と同じ）
    extraArgs: { 'replay-user-messages': null },
  };
}

// 声と文字で共用する 1 回分だけ先に起動する。依頼・履歴・道具の実行先は依頼時まで渡さない。
interface Spare {
  controller: AbortController;
  matches(turn: Setup): boolean;
  initializing?: Promise<WarmQuery>;
  ready?: WarmQuery;
  runTool?: Turn['runTool'];
}
let spare: Spare | undefined;

export function discardVoice(): void {
  const old = spare;
  spare = undefined;
  if (old?.ready) old.ready.close();
  else old?.controller.abort();
}

function signature({ profile, system, tools }: Setup): string {
  return JSON.stringify([profile, system, tools.map(t => [t.name, t.description, t.inputSchema])]);
}

export async function prepareVoice(setup: Setup): Promise<void> {
  if (spare?.matches(setup)) return;
  discardVoice();
  const expected = signature(setup);
  const next: Spare = {
    controller: new AbortController(),
    matches: turn => turn.key === setup.key && signature(turn) === expected,
  };
  spare = next;
  try {
    next.initializing = startup({
      options: options(setup, next.controller, (name, input) => {
        if (!next.runTool) throw new AgentError('tool');
        return next.runTool(name, input);
      }),
    });
    const ready = await next.initializing;
    if (spare !== next) { ready.close(); return; }
    next.ready = ready;
  } catch {
    if (spare === next) discardVoice();
  }
}

export async function runClaude(turn: Turn): Promise<void> {
  turn.signal.throwIfAborted();
  // 発話が準備の完了に先行した場合も、同じ起動を二重に始めない。
  if (spare && !spare.ready && spare.matches(turn)) {
    await spare.initializing?.catch(() => undefined);
    turn.signal.throwIfAborted();
  }
  const prepared = spare?.ready && spare.matches(turn) ? spare : undefined;
  if (prepared) {
    spare = undefined;
    prepared.runTool = turn.runTool;
  }
  const abortController = prepared?.controller ?? new AbortController();
  const abort = () => abortController.abort();
  // Pleiad と同じく、回の全体にも道具の回数にも上限は置かない。止めるのは人の停止（turn.signal）だけ。
  turn.signal.addEventListener('abort', abort, { once: true });
  try {
    const session = prepared?.ready?.query(prompt(turn)) ??
      query({ prompt: prompt(turn), options: options(turn, abortController, turn.runTool) });
    let streamed = false;
    try {
      // for await の途中 return は子プロセスの終了を最大 2 秒待つ。
      // 結果が確定したら finally で非同期の終了処理を始め、読み上げの末尾をすぐ渡す。
      while (true) {
        const { value: message, done } = await session.next();
        if (done) throw new AgentError('net');
        turn.signal.throwIfAborted();
        if (message.type === 'system' && message.subtype === 'api_retry') {
          // SDK 内の待機と振り分け側の再試行を重ねない。
          checkProviderError(turn.profile, message.error_status ?? 0, JSON.stringify(message));
          if (message.error_status === null || message.error_status >= 500) throw new AgentError('net');
        }
        if (message.type === 'rate_limit_event') {
          const info = message.rate_limit_info;
          const percent = info.status === 'rejected' ? 100 : (info.utilization ?? NaN) * 100;
          noteUsage(turn.profile, info.rateLimitType ?? 'default', percent, info.resetsAt ? info.resetsAt * 1000 : undefined, turn.key);
          if (info.status === 'rejected') throw new AgentError('limit');
        }
        if (message.type === 'stream_event' && !message.parent_tool_use_id) {
          const event = message.event;
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta' && event.delta.text) {
            streamed = true;
            turn.delta(event.delta.text);
          }
        }
        if (message.type === 'assistant' && message.error) {
          // Fireworks の 412 は SDK では unknown で、HTTP 番号はエラー本文にだけ残る。
          const details = JSON.stringify(message.message?.content ?? '');
          const status = details.match(/\b(402|403|412|429)\b/)?.[1];
          checkProviderError(turn.profile, status ? Number(status) : message.error === 'billing_error' ? 402 : 0, details);
          if (message.error === 'authentication_failed') throw new AgentError('key');
          if (message.error === 'rate_limit' || message.error === 'billing_error') throw new AgentError('limit');
          if (message.error === 'model_not_found' || message.error === 'invalid_request') throw new AgentError('model');
          throw new AgentError('net');
        }
        // 途中送信の折り込みの echo（Pleiad の takeDelivered）。最初の頼みの echo は覚えていないので素通りする
        if (message.type === 'user' && 'isReplay' in message && message.isReplay && turn.steers) {
          const content = message.message.content;
          turn.steers.echo(message.uuid, typeof content === 'string' ? content : null);
        }
        if (message.type === 'system' && message.subtype === 'init') turn.steers?.started();
        if (message.type === 'result') {
          if (message.subtype !== 'success' || message.is_error) throw new AgentError('net');
          turn.steers?.resulted();
          // 区切りが来ないまま内部のターンが終わったときは、CLI が溜まった頼みを次の内部のターンとして取り出す。
          // その答えも同じ回の中で流れるので、渡るまで読み続ける（Pleiad の heldResult と同じ考え）
          if (turn.steers?.inFlight) continue;
          if (!streamed && message.result) turn.delta(message.result);
          if (!streamed && !message.result) throw new AgentError('net');
          // 流し込みを閉じる。これ以降に足された頼みは、作業の後で送る（late）
          turn.steers?.seal();
          return;
        }
      }
    } finally {
      session.close();
    }
  } finally {
    if (prepared) prepared.runTool = undefined;
    turn.signal.removeEventListener('abort', abort);
  }
}
