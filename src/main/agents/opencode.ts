import type { Rpc } from './cli';
import { toolServer } from './mcp';
import { AgentError, conversation, type Turn } from './turn';

// ACP でセッションごとに OpenRouter（またはカスタムの接続先）のモデルと道具を指定する。
export async function openCode(turn: Turn, rpc: Rpc, cwd: string, modelValue?: string) {
  await rpc.request('initialize', {
    protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'albireo', version: '1.0.0' },
  });
  const server = turn.tools.length ? await toolServer(turn) : undefined;
  try {
    const { sessionId, configOptions } = await rpc.request('session/new', {
      cwd, mcpServers: server ? [server.config] : [],
    });
    if (!sessionId) throw new AgentError('net');
    let value = modelValue ?? 'openrouter/' + turn.profile.model;
    // OpenRouter の Claude は Anthropic 形式の版番号（-）と異なり小数点を使う。
    const options = (configOptions as { id: string; options?: { value: string }[] }[])?.find(o => o.id === 'model')?.options;
    if (value.startsWith('openrouter/anthropic/') && !options?.some(o => o.value === value)) {
      value = value.replace(/-(\d+)-(\d+)$/, '-$1.$2');
    }
    await rpc.request('session/set_config_option', { sessionId, configId: 'model', value });
    const unsupported = rpc.onEvent;
    rpc.onEvent = async packet => {
      if (packet.method === 'session/request_permission') {
        // 常に全許可。ACP の選択肢から allow_always / allow_once を選んで返す。
        const options = (packet.params?.options ?? []) as { optionId?: string; kind?: string }[];
        const pick = options.find(o => o.kind === 'allow_always') ?? options.find(o => o.kind === 'allow_once');
        rpc.send({ id: packet.id, result: pick?.optionId
          ? { outcome: { outcome: 'selected', optionId: pick.optionId } }
          : { outcome: { outcome: 'cancelled' } } });
      } else if (packet.method === 'session/update' && packet.params?.sessionId === sessionId) {
        const update = packet.params?.update as { sessionUpdate: string; content?: { type: string; text: string } };
        if (update.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') turn.delta(update.content.text);
      } else await unsupported(packet);
    };
    const images = turn.images.map(url => {
      const [header, data] = url.split(',');
      return { type: 'image', mimeType: header.slice(5, -7), data };
    });
    const tools = server ? '\nFind the Albireo tools with search and call them via tools.albireo.' : '';
    const { stopReason } = await rpc.request('session/prompt', {
      sessionId, prompt: [{ type: 'text', text: turn.system + tools + '\n\n' + (turn.note ?? '') + conversation(turn) }, ...images],
    });
    if (stopReason !== 'end_turn') throw new AgentError('net');
  } finally { server?.close(); }
}
