import type { Rpc } from './cli';
import { AgentError, cliError, conversation, type Turn } from './turn';

// app-server の dynamicTools で Albireo の道具だけを公開する。
export async function codex(turn: Turn, rpc: Rpc, cwd: string) {
  await rpc.request('initialize', {
    clientInfo: { name: 'albireo', version: '1.0.0' }, capabilities: { experimentalApi: true },
  });
  rpc.send({ method: 'initialized' });
  const { thread } = await rpc.request('thread/start', {
    ephemeral: true, cwd, approvalPolicy: 'never', sandbox: 'read-only',
    model: turn.profile.model, modelProvider: 'albireo', baseInstructions: turn.system,
    config: {
      'model_providers.albireo': {
        name: 'OpenAI', env_key: 'OPENAI_API_KEY', base_url: turn.profile.baseUrl, wire_api: 'responses',
        request_max_retries: 0, stream_max_retries: 0,
      },
      'features.shell_tool': false, 'features.unified_exec': false, 'features.multi_agent': false,
      'features.multi_agent_v2': false, 'features.code_mode': false, 'features.hooks': false,
      'features.view_image': false, 'features.goals': false, 'features.apps': false,
      'features.memories': false, web_search: 'disabled',
    },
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
    threadId, input: [{ type: 'text', text: conversation(turn) }, ...turn.images.map(url => ({ type: 'image', url }))],
  });
  while (!completed) await rpc.onEvent(await rpc.receive());
}
