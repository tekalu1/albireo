import type { Rpc } from './cli';
import { toolServer } from './mcp';
import { openSession, promptBlocks } from './acp';
import { AgentError, type Turn } from './turn';

// ACP でセッションごとにモデルと道具を指定する。接続先は OpenCode に自分で設定したもの（opencode auth login）をそのまま使う。
// モデルは指定したとき（「接続先/モデル」の形）だけ、そのまま渡す。無ければ OpenCode の既定。
// 前の回の会話は session/resume・session/load で続ける（acp.ts の openSession）。
export async function openCode(turn: Turn, rpc: Rpc, cwd: string) {
  await rpc.request('initialize', {
    protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'albireo', version: '1.0.0' },
  });
  const server = turn.tools.length ? await toolServer(turn) : undefined;
  try {
    let sessionId: string | undefined;
    const live = { on: false };
    const unsupported = rpc.onEvent;
    rpc.onEvent = async packet => {
      if (packet.method === 'session/request_permission') {
        // 常に全許可。ACP の選択肢から allow_always / allow_once を選んで返す。
        const options = (packet.params?.options ?? []) as { optionId?: string; kind?: string }[];
        const pick = options.find(o => o.kind === 'allow_always') ?? options.find(o => o.kind === 'allow_once');
        rpc.send({ id: packet.id, result: pick?.optionId
          ? { outcome: { outcome: 'selected', optionId: pick.optionId } }
          : { outcome: { outcome: 'cancelled' } } });
      } else if (packet.method === 'session/update') {
        const update = packet.params?.update as { sessionUpdate: string; content?: { type: string; text: string } };
        if (live.on && packet.params?.sessionId === sessionId && update.sessionUpdate === 'agent_message_chunk' &&
            update.content?.type === 'text') turn.delta(update.content.text);
      } else await unsupported(packet);
    };
    const opened = await openSession(turn, rpc, cwd, server ? [server.config] : [], live);
    sessionId = opened.sessionId;
    const model = turn.profile.model.trim();
    if (model) await rpc.request('session/set_config_option', { sessionId, configId: 'model', value: model });
    const { stopReason } = await rpc.request('session/prompt', { sessionId, prompt: promptBlocks(turn, server, opened.text, opened.images) });
    if (stopReason !== 'end_turn') throw new AgentError('net');
  } finally { server?.close(); }
}
