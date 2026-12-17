import type { Rpc } from './cli';
import { AgentError, cliError, conversation, type Turn } from './turn';

/** app-server の initialize（Pleiad の core/backends/codex-rpc.mjs と同じ 2 手。initialize の後に initialized を送る） */
export const CODEX_INITIALIZE = { clientInfo: { name: 'albireo', version: '1.0.0' }, capabilities: { experimentalApi: true } };

// app-server の dynamicTools で Albireo の道具を足し、Codex 標準の道具（シェル・ファイル・検索・Web）も全部使う。
// 接続先とログインは、その PC の Codex の設定（~/.codex）のまま。モデルは指定したときだけ渡す（無ければ Codex の既定）。
export async function codex(turn: Turn, rpc: Rpc, cwd: string) {
  await rpc.request('initialize', CODEX_INITIALIZE);
  rpc.send({ method: 'initialized' });
  const { thread } = await rpc.request('thread/start', {
    ephemeral: true, cwd, approvalPolicy: 'never', sandbox: 'danger-full-access',
    ...(turn.profile.model ? { model: turn.profile.model } : {}), baseInstructions: turn.system,
    config: { web_search: 'live' },
    dynamicTools: turn.tools.map(({ name, description, inputSchema }) =>
      ({ type: 'function', name, description, inputSchema, deferLoading: false })),
  });
  const threadId = (thread as { id?: string })?.id;
  if (!threadId) throw new AgentError('net');
  let completed = false;
  const streamed = new Set<unknown>();
  const unsupported = rpc.onEvent;
  rpc.onEvent = async packet => {
    const { id, method, params = {} } = packet;
    if (method === 'item/tool/call' && id != null && typeof params.tool === 'string') {
      const parts = await turn.runTool(params.tool, params.arguments);
      const contentItems = parts.map(part => part.type === 'text' ? { type: 'inputText', text: part.text } :
        { type: 'inputImage', imageUrl: 'data:' + part.mime + ';base64,' + part.base64 });
      rpc.send({ id, result: { success: true, contentItems } });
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
    threadId, input: [...(turn.note ? [{ type: 'text', text: turn.note }] : []), { type: 'text', text: conversation(turn) }, ...turn.images.map(url => ({ type: 'image', url }))],
  });
  while (!completed) await rpc.onEvent(await rpc.receive());
}
