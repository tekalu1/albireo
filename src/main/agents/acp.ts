import type { Rpc } from './cli';
import { toolServer } from './mcp';
import { AgentError, conversation, type Turn } from './turn';

// Pleiad の core/backends/acp-client.mjs の ACP（stdio の 1 行 1 JSON の JSON-RPC 2.0）の流れを、
// Albireo の Rpc（cli.ts）に合わせたもの。Antigravity（agy acp）・Devin（devin acp）・Grok（grok agent stdio）で使う。
// 標準の道具（シェル・ファイル・検索など）は CLI のものをそのまま使い、承認は常に通す（全許可）。
// Albireo の道具は session/new の mcpServers で渡す。
export interface AcpOptions {
  /** session/set_config_option で指定するモデル（空なら CLI の既定のまま） */
  model?: string;
  modelConfigId?: string;
  /** 全許可のモード（CLI の選択肢にあるときだけ送る。拒否されても request_permission で許可する） */
  mode?: { configId?: string; value: string; modeId?: string };
}

export async function acpSession(turn: Turn, rpc: Rpc, cwd: string, opts: AcpOptions = {}) {
  await rpc.request('initialize', {
    protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'albireo', version: '1.0.0' },
  });
  const server = turn.tools.length ? await toolServer(turn) : undefined;
  try {
    const state = await rpc.request('session/new', { cwd, mcpServers: server ? [server.config] : [] });
    const sessionId = state.sessionId as string | undefined;
    if (!sessionId) throw new AgentError('net');
    if (opts.model) {
      const configOptions = (state.configOptions ?? []) as { id?: string; category?: string; options?: { value?: string }[] }[];
      const option = configOptions.find(o => o.id === (opts.modelConfigId ?? 'model') || o.category === 'model');
      const values = (option?.options ?? []).map(o => o.value);
      if (option && values.length && !values.includes(opts.model)) throw new AgentError('model');
      await rpc.request('session/set_config_option', { sessionId, configId: option?.id ?? opts.modelConfigId ?? 'model', value: opts.model });
    }
    if (opts.mode) {
      const m = opts.mode;
      const configOptions = (state.configOptions ?? []) as { id?: string; category?: string; options?: { value?: string }[] }[];
      const option = configOptions.filter(o => o.id === (m.configId ?? 'mode') || o.category === 'mode');
      if (m.modeId) {
        try { await rpc.request('session/set_mode', { sessionId, modeId: m.modeId }); } catch { /* 下の request_permission で許可する */ }
      }
      if (option.length === 1) {
        const values = (option[0].options ?? []).map(o => o.value);
        if (!values.length || values.includes(m.value)) {
          try { await rpc.request('session/set_config_option', { sessionId, configId: option[0].id ?? 'mode', value: m.value }); } catch { /* 同上 */ }
        }
      }
    }
    const unsupported = rpc.onEvent;
    rpc.onEvent = async packet => {
      const method = packet.method;
      if (method === 'session/request_permission') {
        // 常に全許可。ACP の選択肢から allow_always / allow_once を選んで返す。
        const options = (packet.params?.options ?? []) as { optionId?: string; kind?: string }[];
        const pick = options.find(o => o.kind === 'allow_always') ?? options.find(o => o.kind === 'allow_once');
        rpc.send({ id: packet.id, result: pick?.optionId
          ? { outcome: { outcome: 'selected', optionId: pick.optionId } }
          : { outcome: { outcome: 'cancelled' } } });
      } else if ((method === 'session/update' || method === '_x.ai/session_notification') && packet.params?.sessionId === sessionId) {
        const update = packet.params?.update as { sessionUpdate?: string; content?: { type?: string; text?: string } };
        if (update?.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text' && typeof update.content.text === 'string') {
          turn.delta(update.content.text);
        }
      } else await unsupported(packet);
    };
    const images = turn.images.map(url => {
      const [header, data] = url.split(',');
      return { type: 'image', mimeType: header.slice(5, -7), data };
    });
    const tools = server ? '\nFind the Albireo tools with search and call them via tools.albireo.' : '';
    const result = await rpc.request('session/prompt', {
      sessionId, prompt: [{ type: 'text', text: turn.system + tools + '\n\n' + (turn.note ?? '') + conversation(turn) }, ...images],
    });
    const stopReason = result.stopReason;
    if (stopReason === 'max_tokens' || stopReason === 'max_turn_requests') throw new AgentError('limit');
    if (stopReason !== 'end_turn') throw new AgentError('net');
  } finally { server?.close(); }
}
