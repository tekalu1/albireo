import type { Rpc } from './cli';
import { AgentError, cliError, ephemeralOf, promptOf, type Turn } from './turn';
import { endpointModel } from '@shared/agent';
import { endpointProfile, supportsServerSearch } from './endpoint';

/** app-server の initialize（Pleiad の core/backends/codex-rpc.mjs と同じ 2 手。initialize の後に initialized を送る） */
export const CODEX_INITIALIZE = { clientInfo: { name: 'albireo', version: '1.0.0' }, capabilities: { experimentalApi: true } };

/** Codex の道具の item の種類（item/started・item/completed で時間を数える） */
const NATIVE_TOOLS = new Set(['commandExecution', 'fileChange', 'mcpToolCall', 'webSearch', 'imageView']);

// app-server の dynamicTools で Albireo の道具を足し、Codex 標準の道具も使う。
// ログイン時は PC の Codex の設定を使い、接続先を選んだときは専用のプロバイダーとモデルを指定する。
export async function codex(turn: Turn, rpc: Rpc, cwd: string) {
  await rpc.request('initialize', CODEX_INITIALIZE);
  rpc.send({ method: 'initialized' });
  const endpoint = endpointProfile(turn.profile);
  const model = endpoint ? endpointModel(turn.profile) : turn.profile.model;
  const common = {
    cwd, approvalPolicy: 'never', sandbox: 'danger-full-access',
    ...(model ? { model } : {}), baseInstructions: turn.system,
    ...(endpoint ? { modelProvider: 'albireo' } : {}),
    config: {
      // OpenAI のサーバー側の検索に対応しない接続先では、検索を含むリクエスト自体が拒否される。
      web_search: supportsServerSearch(turn.profile, 'OPENAI_API_KEY') ? 'live' : 'disabled',
      ...(endpoint ? {
        'model_providers.albireo': {
          name: turn.profile.name || 'Custom', env_key: 'ALBIREO_API_KEY', base_url: turn.profile.baseUrl,
          wire_api: 'responses', request_max_retries: 0, stream_max_retries: 0,
        },
      } : {}),
    },
  };
  // 前の回の thread を続ける（Pleiad の codex.mjs の thread/resume）。Albireo の道具（dynamicTools）は thread に残っている。
  // 続けられなければ（消えた・読めない）、新しく始めて引き継ぐ
  let resume = turn.resume;
  let threadId: string | undefined;
  if (resume) {
    // 会話の中身は受け取らない（excludeTurns）。それを知らない版には付けずに送り直す（Pleiad の requestWithoutTurns）
    for (const extra of [{ excludeTurns: true }, {}]) {
      try {
        const { thread } = await rpc.request('thread/resume', { threadId: resume.id, ...common, ...extra });
        threadId = (thread as { id?: string })?.id;
        break;
      } catch (error) {
        if (error instanceof AgentError && error.reason !== 'net') throw error;
      }
    }
    if (threadId !== resume.id) resume = undefined;
  }
  if (!resume) {
    const { thread } = await rpc.request('thread/start', {
      ...common, ...(ephemeralOf(turn) ? { ephemeral: true } : {}),
      dynamicTools: turn.tools.map(({ name, description, inputSchema }) =>
        ({ type: 'function', name, description, inputSchema, deferLoading: false })),
    });
    threadId = (thread as { id?: string })?.id;
  }
  if (!threadId) throw new AgentError('net');
  turn.onSession?.(threadId);
  let completed = false;
  const streamed = new Set<unknown>();
  const unsupported = rpc.onEvent;
  rpc.onEvent = async packet => {
    const { id, method, params = {} } = packet;
    if (method === 'item/tool/call' && id != null && typeof params.tool === 'string') {
      const execution = await turn.runTool(params.tool, params.arguments);
      const contentItems = execution.parts.map(part => part.type === 'text' ? { type: 'inputText', text: part.text } :
        { type: 'inputImage', imageUrl: 'data:' + part.mime + ';base64,' + part.base64 });
      rpc.send({ id, result: { success: execution.isError !== true, contentItems } });
    } else if ((method === 'item/started' || method === 'item/completed') && NATIVE_TOOLS.has((params.item as { type?: string })?.type ?? '')) {
      // Codex の道具（コマンド・ファイルの変更・検索など）の始まりと終わり。Albireo の道具（dynamicToolCall）は runTool の側で数える
      const item = params.item as { id: string; type: string };
      turn.onTool?.(item.id, item.type, method === 'item/started' ? 'start' : 'end');
    } else if (method === 'item/agentMessage/delta' && typeof params.delta === 'string' && params.delta) {
      streamed.add(params.itemId);
      turn.delta(params.delta);
    } else if (method === 'item/completed') {
      const item = params.item as { id: string; type: string; text?: string };
      if (item.type === 'agentMessage' && item.text && !streamed.has(item.id)) turn.delta(item.text);
    } else if (method === 'turn/completed') {
      const result = params.turn as { status: string; error?: unknown };
      if (result.status !== 'completed') throw cliError(result.error);
      completed = true;
    } else if (method === 'error' && !params.willRetry) throw cliError(params.error);
    else await unsupported(packet);
  };
  await rpc.request('turn/start', {
    threadId, input: [...(turn.note ? [{ type: 'text', text: turn.note }] : []), { type: 'text', text: resume ? resume.prompt : promptOf(turn) },
      ...(resume ? resume.images : turn.images).map(url => ({ type: 'image', url }))],
  });
  while (!completed) await rpc.onEvent(await rpc.receive());
}
