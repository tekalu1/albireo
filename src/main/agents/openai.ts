import { DEFAULT_AGENT } from '@shared/agent';
import { checkChat } from './connections';
import { AgentError, checkProviderError, modelId, type Turn } from './turn';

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
async function* choices(response: Response, profile: Turn['profile']): AsyncGenerator<Choice> {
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
      if (event.error) {
        checkProviderError(profile, Number(event.error.code ?? event.error.status), JSON.stringify(event.error));
        throw new AgentError('net');
      }
      const choice: Choice | undefined = event.choices?.[0];
      if (!choice) continue;
      if (choice.finish_reason) finished = true;
      yield choice;
    }
  }
  if (!finished) throw new AgentError('net');
}

async function complete(turn: Turn, messages: unknown[], allowEmpty: boolean) {
  const { profile, key, tools, signal } = turn;
  const base = (profile.baseUrl || DEFAULT_AGENT.baseUrl!).replace(/\/+$/, '');
  const response = await fetch(base + '/chat/completions', {
    method: 'POST', redirect: 'error',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      model: modelId(profile.model), messages, stream: true,
      ...(base === DEFAULT_AGENT.baseUrl && { reasoning_effort: 'none' }),
      tools: tools.length ? tools.map(({ name, description, inputSchema }) => ({
        type: 'function', function: { name, description, parameters: inputSchema },
      })) : undefined,
    }),
  });
  await checkChat(profile, response);

  let text = '';
  const calls: ToolCall[] = [];
  for await (const { delta, finish_reason } of choices(response, profile)) {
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
  // 道具を使った後は「成功したら黙る」方針で本文が空のことがある。1 回目の空応答だけ失敗にする。
  if (!text && !calls.length && !allowEmpty) throw new AgentError('net');
  return { text, calls };
}

/**
 * Pleiad の bot と同じく、道具の回数に上限は置かない。回を終えるのは、モデルが道具を呼ばずに返したときと、
 * 人の止めるキー・止めるボタン（turn.signal）だけ。
 */
export async function runOpenAI(turn: Turn) {
  const messages: unknown[] = [
    { role: 'system', content: turn.system },
    ...turn.history.map(({ role, text }, index) => ({
      role, content: index === turn.history.length - 1 ? userContent(text, turn.images) : text,
    })),
  ];
  // 中断の後に添える文（interrupt-stops.ts）は、人の発言とは別の入力にして前に置く（Pleiad の codex.mjs と同じ）
  if (turn.note) messages.splice(messages.length - 1, 0, { role: 'user', content: turn.note });
  for (let round = 0; ; round++) {
    turn.signal.throwIfAborted();
    // 区切り（道具の結果を返した後・返事を書き終えた後）。作業中に足した頼みを、人の発言として渡す（steer.ts）
    for (const item of round > 0 ? turn.steers?.take() ?? [] : []) messages.push({ role: 'user', content: item.text });
    const { text, calls } = await complete(turn, messages, round > 0);
    if (!calls.length) {
      // 書き終えるまでに足された頼みは、同じ回の中で続けて答える（Pleiad の Claude と同じ）
      if (turn.steers?.waiting) {
        messages.push({ role: 'assistant', content: text || null });
        continue;
      }
      turn.steers?.seal();
      return;
    }
    messages.push({ role: 'assistant', content: text || null, tool_calls: calls });
    const images: string[] = [];
    for (const call of calls) {
      turn.signal.throwIfAborted();
      if (!call?.id || !call.function.name) throw new AgentError('tool');
      let input: unknown;
      try { input = JSON.parse(call.function.arguments || '{}'); }
      catch { throw new AgentError('tool'); }
      const parts = await turn.runTool(call.function.name, input);
      const content = parts.map(part => {
        if (part.type === 'text') return part.text;
        images.push(`data:${part.mime};base64,${part.base64}`);
        return 'image ' + images.length;
      }).join('\n');
      messages.push({ role: 'tool', tool_call_id: call.id, content });
    }
    // Chat Completions は tool の画像を受け取らない。全呼び出しに応答してから画像を渡す。
    if (images.length) messages.push({ role: 'user', content: userContent('道具から返った画像です。', images) });
  }
}
