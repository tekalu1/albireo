import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import {
  createSdkMcpServer, query, tool,
  type Options, type SDKUserMessage, type SpawnOptions, type SpawnedProcess,
} from '@anthropic-ai/claude-agent-sdk';
import workerPath from './claude-spawn.ts?modulePath';
import { endpointModel, type AgentProfile } from '@shared/agent';
import { z } from 'zod';
import { noteUsage } from './connections';
import { cliPath, findClaude } from './claude-path';
import { endpointEnv, endpointHome, endpointProfile, supportsServerSearch } from './endpoint';
import { AgentError, checkProviderError, ephemeralOf, modelId, promptOf, type Turn } from './turn';
import { workDir } from './native';
import { computerShellEnv, SERVER_NAME } from '../computer';

type Setup = Pick<Turn, 'profile' | 'key' | 'system' | 'tools'>;

// 接続先のない Claude Code はその PC のログインのまま使う。接続先があるときは専用の置き場と鍵を渡す。
// Pleiad の claudeCompatVars と同様、別の接続先の認証や追加ヘッダーを混ぜない（決まった名前だけ渡す）。
// Mac の Claude Code はログインをキーチェーンに置き、USER（無ければ LOGNAME）をアカウント名にして読む。
// 渡さないと読めずに Not logged in（authentication_failed）になる。
function environment(profile?: AgentProfile, key = '') {
  const env: NodeJS.ProcessEnv = {};
  for (const name of ['PATH', 'HOME', 'USER', 'LOGNAME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SystemRoot', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR', 'LANG']) {
    env[name] = process.env[name];
  }
  // ブラウザー: Claude Code の Bash から agent-browser を呼べるよう、接続先と PATH を渡す（Pleiad と同じ形）
  Object.assign(env, computerShellEnv() ?? {});
  // Mac の GUI 起動では PATH が狭く、npm 版の claude（/usr/bin/env node）が node を見つけられない。CLI を探した場所を PATH に足す
  env.PATH = cliPath(env.PATH);
  // ログイン時は Claude Code のトークンを引き継ぐ。接続先を選んだときは endpointEnv でトークンを空にし、選んだ接続先の鍵を渡す。
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN) env.CLAUDE_CODE_OAUTH_TOKEN = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  if (profile && endpointProfile(profile)) Object.assign(env, endpointEnv(profile, key));
  return env;
}

/**
 * 続ける会話の記録（transcript）があるか。無ければ resume は失敗するので、新しく始めて引き継ぐ
 * （Pleiad の claude.mjs の transcriptFileMissing。~/.claude/projects/<作業場所>/<id>.jsonl を探す）
 */
export function transcriptExists(id: string, profile?: AgentProfile): boolean {
  const base = profile && endpointProfile(profile) ? endpointHome(profile) : join(homedir(), '.claude');
  const root = join(base, 'projects');
  try {
    return readdirSync(root).some(dir => existsSync(join(root, dir, id + '.jsonl')));
  } catch { return false; }
}

async function* prompt(turn: Turn, text: string, urls: string[]): AsyncGenerator<SDKUserMessage> {
  const images = urls.map(url => {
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
      message: { role: 'user', content: item.text },
    };
  }
}

function toolServer(definitions: Turn['tools'], runTool: Turn['runTool']) {
  const tools = definitions.map(({ name, description, inputSchema }) => {
    const schema = z.fromJSONSchema(inputSchema);
    if (!(schema instanceof z.ZodObject)) throw new AgentError('tool');
    return tool(name, description, schema.shape, async input => {
      const execution = await runTool(name, input);
      return {
        content: execution.parts.map(part => part.type === 'text' ? part : {
          type: 'image' as const, mimeType: part.mime, data: part.base64,
        }),
        ...(execution.isError ? { isError: true } : {}),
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

function options(setup: Setup, abortController: AbortController, runTool: Turn['runTool'], resume?: string, ephemeral = false): Options {
  const pathToClaudeCodeExecutable = findClaude();
  if (!pathToClaudeCodeExecutable) throw new AgentError('notInstalled');
  return {
    pathToClaudeCodeExecutable,
    model: endpointProfile(setup.profile) ? endpointModel(setup.profile) : modelId(setup.profile.model) || undefined,
    env: environment(setup.profile, setup.key), abortController,
    spawnClaudeCodeProcess: process.platform === 'win32' ? spawnInWorker : undefined,
    // 会話は Claude Code に残し、次の回は resume で続ける（Pleiad の claude.mjs と同じ。persistSession は既定のまま）。
    // resume は作業場所ごとに会話を探すので、作業場所は回によらず同じにする（Pleiad Agent と同じ置き場）
    cwd: workDir(), ...(resume ? { resume } : {}), ...(ephemeral ? { persistSession: false } : {}),
    systemPrompt: setup.system, settingSources: [],
    includePartialMessages: true, thinking: { type: 'disabled' },
    // WebSearch は Anthropic API 側で実行するため、互換接続では外し、WebFetch とシェルは残す。
    // Albireo の道具は MCP サーバーとして足す。
    tools: { type: 'preset', preset: 'claude_code' }, strictMcpConfig: true,
    ...(!supportsServerSearch(setup.profile, 'ANTHROPIC_API_KEY') && { disallowedTools: ['WebSearch'] }),
    permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true,
    mcpServers: setup.tools.length ? { [SERVER_NAME]: toolServer(setup.tools, runTool) } : {},
    // 途中送信が折り込まれた瞬間を、isReplay の user の echo で知る（Pleiad の claude.mjs と同じ）
    extraArgs: { 'replay-user-messages': null },
  };
}

/** 道具の結果の文（文字の部分だけ。画像などは落とす） */
function resultText(content: unknown): string | undefined {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return undefined;
  const texts = content.flatMap(part => part && typeof part === 'object' && part.type === 'text' && typeof part.text === 'string' ? [part.text] : []);
  return texts.length ? texts.join('\n') : undefined;
}

export async function runClaude(turn: Turn): Promise<void> {
  turn.signal.throwIfAborted();
  const abortController = new AbortController();
  const abort = () => abortController.abort();
  // Pleiad と同じく、回の全体にも道具の回数にも上限は置かない。止めるのは人の停止（turn.signal）だけ。
  turn.signal.addEventListener('abort', abort, { once: true });
  try {
    // 続ける会話の記録が無ければ、新しく始めて引き継ぐ（Pleiad の transcriptFileMissing → 記録から作り直す）
    const resume = turn.resume && transcriptExists(turn.resume.id, turn.profile) ? turn.resume : undefined;
    const session = query({
      prompt: prompt(turn, resume ? resume.prompt : promptOf(turn), resume ? resume.images : turn.images),
      options: options(turn, abortController, turn.runTool, resume?.id, ephemeralOf(turn)),
    });
    let streamed = false;
    /** 道具を使った（黙る方針で、成功しても本文が無いことがある） */
    let acted = false;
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
        // 会話の今の大きさ（Pleiad の claude.mjs と同じく、入力・キャッシュの読み・書きの和）。子のエージェントの分は数えない
        if (message.type === 'assistant' && !message.parent_tool_use_id && message.message?.usage) {
          const usage = message.message.usage;
          turn.onContext?.((usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0));
        }
        // Claude Code の道具（Bash など）の始まりと終わり。Albireo の道具は runTool の側で数える
        if (message.type === 'assistant' && Array.isArray(message.message?.content)) {
          for (const block of message.message.content) {
            if (block.type !== 'tool_use') continue;
            acted = true;
            if (!block.name.startsWith(`mcp__${SERVER_NAME}__`)) turn.onTool?.(block.id, block.name, 'start', block.input);
          }
        }
        if (message.type === 'user' && Array.isArray(message.message.content)) {
          for (const block of message.message.content) {
            if (typeof block === 'object' && block.type === 'tool_result') turn.onTool?.(block.tool_use_id, '', 'end', resultText(block.content));
          }
        }
        // 途中送信の折り込みの echo（Pleiad の takeDelivered）。最初の頼みの echo は覚えていないので素通りする
        if (message.type === 'user' && 'isReplay' in message && message.isReplay && turn.steers) {
          const content = message.message.content;
          turn.steers.echo(message.uuid, typeof content === 'string' ? content : null);
        }
        if (message.type === 'system' && message.subtype === 'init') {
          // 続けたのに別の会話になったら、そのまま進めない（Pleiad の resumeMismatch）。次の回は新しく始めて引き継ぐ
          if (resume && message.session_id !== resume.id) {
            turn.onSession?.(null);
            throw new AgentError('net');
          }
          turn.onSession?.(message.session_id);
          turn.steers?.started();
        }
        if (message.type === 'result') {
          if (message.subtype !== 'success' || message.is_error) throw new AgentError('net');
          turn.steers?.resulted();
          // 区切りが来ないまま内部のターンが終わったときは、CLI が溜まった頼みを次の内部のターンとして取り出す。
          // その答えも同じ回の中で流れるので、渡るまで読み続ける（Pleiad の heldResult と同じ考え）
          if (turn.steers?.inFlight) continue;
          if (!streamed && message.result) turn.delta(message.result);
          // 道具も本文も無いのは接続先の失敗。道具を使って黙って終えたのは成功（speech.ts の黙る方針）。圧縮の回は本文が無い
          if (!streamed && !message.result && !acted && !turn.compact) throw new AgentError('net');
          // 流し込みを閉じる。これ以降に足された頼みは、作業の後で送る（late）
          turn.steers?.seal();
          return;
        }
      }
    } finally {
      session.close();
    }
  } finally {
    turn.signal.removeEventListener('abort', abort);
  }
}
