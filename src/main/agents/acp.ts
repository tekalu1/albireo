import type { Rpc } from './cli';
import { toolServer } from './mcp';
import { AgentError, promptOf, type Turn } from './turn';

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

/**
 * ACP の会話を開く。前の回の会話があれば session/resume、無ければ session/load で開き（Pleiad の grok.mjs・antigravity.mjs）、
 * どちらも断られたら session/new で新しく始めて引き継ぐ。load は前の会話を通知で流し直すので、開き終えるまで本文は受けない
 * （live が false の間。Pleiad も流し直しは本文として出さない）
 */
export async function openSession(turn: Turn, rpc: Rpc, cwd: string, mcpServers: unknown[], live: { on: boolean }) {
  const resume = turn.resume;
  if (resume) {
    for (const method of ['session/resume', 'session/load']) {
      try {
        const state = await rpc.request(method, { sessionId: resume.id, cwd, mcpServers });
        live.on = true;
        turn.onSession?.(resume.id);
        return { sessionId: resume.id, state, text: resume.prompt, images: resume.images };
      } catch (error) {
        if (error instanceof AgentError && error.reason !== 'net') throw error;
      }
    }
  }
  live.on = true;
  const state = await rpc.request('session/new', { cwd, mcpServers });
  const sessionId = state.sessionId as string | undefined;
  if (!sessionId) throw new AgentError('net');
  turn.onSession?.(sessionId);
  return { sessionId, state, text: promptOf(turn), images: turn.images };
}

export interface AcpUpdate {
  sessionUpdate?: string; content?: { type?: string; text?: string }; toolCallId?: string; title?: string; status?: string;
}

/** 本文の追記と、CLI の道具（tool_call）の始まり・終わり（返事の記録の toolCalls に残す） */
export function acpUpdate(turn: Turn, update: AcpUpdate | undefined) {
  if (update?.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text' && typeof update.content.text === 'string') {
    turn.delta(update.content.text);
  } else if (update?.sessionUpdate === 'tool_call' && update.toolCallId) {
    turn.onTool?.(update.toolCallId, update.title ?? '', 'start');
  } else if (update?.sessionUpdate === 'tool_call_update' && update.toolCallId && (update.status === 'completed' || update.status === 'failed')) {
    turn.onTool?.(update.toolCallId, '', 'end');
  }
}

/** session/prompt の中身。ACP には system の口が無いので、その回の指示を毎回先に置く（続ける会話でも、その回の指示に替わる） */
export function promptBlocks(turn: Turn, server: unknown, text: string, images: string[]) {
  const tools = server ? '\nFind the Albireo tools with search and call them via tools.albireo.' : '';
  return [{ type: 'text', text: turn.system + tools + '\n\n' + (turn.note ?? '') + text }, ...images.map(url => {
    const [header, data] = url.split(',');
    return { type: 'image', mimeType: header.slice(5, -7), data };
  })];
}

export async function acpSession(turn: Turn, rpc: Rpc, cwd: string, opts: AcpOptions = {}) {
  await rpc.request('initialize', {
    protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'albireo', version: '1.0.0' },
  });
  const server = turn.tools.length ? await toolServer(turn) : undefined;
  try {
    let sessionId: string | undefined;
    const live = { on: false };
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
      } else if (method === 'session/update' || method === '_x.ai/session_notification') {
        const update = packet.params?.update as AcpUpdate;
        if (live.on && packet.params?.sessionId === sessionId) acpUpdate(turn, update);
      } else await unsupported(packet);
    };
    const opened = await openSession(turn, rpc, cwd, server ? [server.config] : [], live);
    const state = opened.state;
    sessionId = opened.sessionId;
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
    const result = await rpc.request('session/prompt', { sessionId, prompt: promptBlocks(turn, server, opened.text, opened.images) });
    const stopReason = result.stopReason;
    if (stopReason === 'max_tokens' || stopReason === 'max_turn_requests') throw new AgentError('limit');
    if (stopReason !== 'end_turn') throw new AgentError('net');
  } finally { server?.close(); }
}
