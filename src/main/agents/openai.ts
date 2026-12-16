import { DEFAULT_AGENT } from '@shared/agent';
import { pcModel } from '@shared/computer';
import { readUsage } from './connections';
import { AgentError, checkBilling, modelId, type Turn } from './turn';

interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

interface Choice {
  delta?: {
    content?: string;
    tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[];
  };
  finish_reason?: string;
}

function userContent(text: string, images: string[]) {
  if (!images.length) return text;
  return [
    { type: 'text', text },
    ...images.map(url => ({ type: 'image_url', image_url: { url } })),
  ];
}

// TCP の区切りと UTF-8 の文字・イベントの区切りは一致しない。
async function* choices(response: Response): AsyncGenerator<Choice> {
  if (!response.body) throw new AgentError('net');
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;
  for await (const bytes of response.body) {
    buffer += decoder.decode(bytes, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      if (!data) continue;
      const event = JSON.parse(data);
      if (event.error) throw new AgentError('net');
      const choice: Choice | undefined = event.choices?.[0];
      if (!choice) continue;
      if (choice.finish_reason) finished = true;
      yield choice;
    }
  }
  if (!finished) throw new AgentError('net');
}

async function complete(turn: Turn, messages: unknown[], model = turn.profile.model,
  deadline = AbortSignal.any([turn.signal, AbortSignal.timeout(60_000)])) {
  const { profile, key, tools, signal } = turn;
  const base = (profile.baseUrl || DEFAULT_AGENT.baseUrl!).replace(/\/+$/, '');
  const response = await fetch(base + '/chat/completions', {
    method: 'POST', redirect: 'error',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    signal: deadline,
    body: JSON.stringify({
      model: modelId(model), messages, stream: true,
      tool_choice: turn.firstTool && turn.firstTool !== 'required'
        ? { type: 'function', function: { name: turn.firstTool } } : turn.firstTool,
      ...(base === DEFAULT_AGENT.baseUrl && { reasoning_effort: 'none' }),
      tools: tools.length ? tools.map(({ name, description, inputSchema }) => ({
        type: 'function', function: { name, description, parameters: inputSchema },
      })) : undefined,
    }),
  });
  readUsage(profile, response.headers);
  if (!response.ok) {
    await response.body?.cancel();
    checkBilling(profile, response.status);
    if (response.status === 401) throw new AgentError('key');
    if (response.status === 429 || response.status === 402) throw new AgentError('limit');
    throw new AgentError(response.status >= 500 ? 'net' : 'model');
  }

  let text = '';
  const calls: ToolCall[] = [];
  for await (const { delta, finish_reason } of choices(response)) {
    signal.throwIfAborted();
    if (delta?.content) {
      text += delta.content;
      turn.delta(delta.content);
    }
    for (const part of delta?.tool_calls ?? []) {
      const call = calls[part.index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } };
      if (part.id) call.id = part.id;
      call.function.name += part.function?.name ?? '';
      call.function.arguments += part.function?.arguments ?? '';
    }
    if (finish_reason === 'length' || finish_reason === 'content_filter') throw new AgentError('model');
  }
  if (!text && !calls.length) throw new AgentError('net');
  return { text, calls };
}

export async function runOpenAI(turn: Turn, computerResult?: (name: string, content: string) => string | undefined) {
  const forDesktop = () => pcModel(turn.signal,
    error => error instanceof AgentError && (error.reason === 'net' || error.reason === 'model'), turn.profile.model);
  let infer = computerResult ? forDesktop() : undefined;
  const messages: unknown[] = [
    { role: 'system', content: turn.system },
    ...turn.history.map(({ role, text }, index) => ({
      role, content: index === turn.history.length - 1 ? userContent(text, turn.images) : text,
    })),
  ];
  for (let round = 0; round < 24; round++) {
    turn.signal.throwIfAborted();
    // 切り替え前の途切れた返事や道具の引数を引き継がない。
    const { text, calls } = infer
      ? await infer((model, deadline) => complete({ ...turn, delta() {} }, messages, model, deadline))
      : await complete(round === 0 ? turn : { ...turn, firstTool: undefined }, messages);
    if (infer && text) turn.delta(text);
    if (!calls.length) return;
    messages.push({ role: 'assistant', content: text || null, tool_calls: calls });
    const images: string[] = [];
    for (const call of calls) {
      turn.signal.throwIfAborted();
      if (!call?.id || !call.function.name) throw new AgentError('tool');
      let input: unknown;
      try { input = JSON.parse(call.function.arguments || '{}'); }
      catch { throw new AgentError('tool'); }
      const parts = await turn.runTool(call.function.name, input);
      // Fireworks 直結で会話している場合は、PC の道具を使った後から適用する。
      if (!infer && turn.profile.baseUrl === DEFAULT_AGENT.baseUrl && turn.profile.model === DEFAULT_AGENT.model &&
          call.function.name.startsWith('computer_') && call.function.name !== 'computer_use') {
        infer = forDesktop();
      }
      const content = parts.map(part => {
        if (part.type === 'text') return part.text;
        images.push(`data:${part.mime};base64,${part.base64}`);
        return 'image ' + images.length;
      }).join('\n');
      const result = computerResult?.(call.function.name, content);
      if (result !== undefined) return result;
      messages.push({ role: 'tool', tool_call_id: call.id, content });
    }
    // Chat Completions は tool の画像を受け取らない。全呼び出しに応答してから画像を渡す。
    if (images.length) messages.push({ role: 'user', content: userContent('道具から返った画像です。', images) });
  }
  throw new AgentError('tool');
}
