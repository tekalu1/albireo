import { createSdkMcpServer, query, tool, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { noteUsage } from './connections';
import { AgentError, modelId, type Turn } from './turn';

function environment(turn: Turn) {
  // Pleiad の claudeCompatVars と同様、別の接続先の認証や追加ヘッダーを混ぜない。
  const env: NodeJS.ProcessEnv = {};
  for (const name of ['PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SystemRoot', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR', 'LANG']) {
    env[name] = process.env[name];
  }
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
  const previous = turn.history.slice(0, -1).map(({ role, text }) => ({ role, text }));
  const last = turn.history.at(-1)!.text;
  const text = previous.length ? `これまでの会話（記録）\n${JSON.stringify(previous)}\n今回の依頼\n${last}` : last;
  const images = turn.images.map(url => {
    const [header, data] = url.split(',');
    const media_type = header.slice(5, -7) as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
    return { type: 'image' as const, source: { type: 'base64' as const, media_type, data } };
  });
  yield {
    type: 'user', parent_tool_use_id: null, client_composed: true,
    message: { role: 'user', content: [{ type: 'text', text }, ...images] },
  };
}

function toolServer(turn: Turn) {
  const tools = turn.tools.map(({ name, description, inputSchema }) => {
    const schema = z.fromJSONSchema(inputSchema);
    if (!(schema instanceof z.ZodObject)) throw new AgentError('tool');
    return tool(name, description, schema.shape, async input => {
      const parts = await turn.runTool(name, input);
      return {
        content: parts.map(part => part.type === 'text' ? part : {
          type: 'image' as const, mimeType: part.mime, data: part.base64,
        }),
      };
    });
  });
  return createSdkMcpServer({ name: 'albireo', tools });
}

export async function runClaude(turn: Turn): Promise<void> {
  const abortController = new AbortController();
  const abort = () => abortController.abort();
  turn.signal.throwIfAborted();
  turn.signal.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 90_000);
  try {
    const session = query({
      prompt: prompt(turn),
      options: {
        model: modelId(turn.profile.model),
        env: environment(turn), abortController,
        systemPrompt: turn.system, settingSources: [], persistSession: false,
        includePartialMessages: true, maxTurns: 24, thinking: { type: 'disabled' },
        tools: [], strictMcpConfig: true,
        mcpServers: turn.tools.length ? { albireo: toolServer(turn) } : {},
        allowedTools: turn.tools.map(t => 'mcp__albireo__' + t.name),
      },
    });
    let streamed = false;
    try {
      for await (const message of session) {
        turn.signal.throwIfAborted();
        if (message.type === 'rate_limit_event') {
          const info = message.rate_limit_info;
          const percent = info.status === 'rejected' ? 100 : (info.utilization ?? 0) * 100;
          noteUsage(turn.profile, info.rateLimitType ?? 'default', percent, info.resetsAt ? info.resetsAt * 1000 : undefined);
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
          if (message.error === 'authentication_failed') throw new AgentError('key');
          if (message.error === 'rate_limit' || message.error === 'billing_error') throw new AgentError('limit');
          if (message.error === 'model_not_found' || message.error === 'invalid_request') throw new AgentError('model');
          throw new AgentError('net');
        }
        if (message.type === 'result') {
          if (message.subtype !== 'success' || message.is_error) throw new AgentError('net');
          if (!streamed && message.result) turn.delta(message.result);
          if (!streamed && !message.result) throw new AgentError('net');
          return;
        }
      }
      throw new AgentError('net');
    } finally {
      session.close();
    }
  } finally {
    clearTimeout(timeout);
    turn.signal.removeEventListener('abort', abort);
  }
}
