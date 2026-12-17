import { DEFAULT_AGENT, NEXUS_MODEL } from '@shared/agent';
import { directDesktop } from './operation';
import { pcModel } from './pc-model';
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

async function complete(turn: Turn, messages: unknown[],
  deadline = AbortSignal.any([turn.signal, AbortSignal.timeout(60_000)]), allowEmpty = false) {
  const { profile, key, tools, signal } = turn;
  const base = (profile.baseUrl || DEFAULT_AGENT.baseUrl!).replace(/\/+$/, '');
  const response = await fetch(base + '/chat/completions', {
    method: 'POST', redirect: 'error',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    signal: deadline,
    body: JSON.stringify({
      model: modelId(profile.model), messages, stream: true,
      tool_choice: turn.firstTool && turn.firstTool !== 'required'
        ? { type: 'function', function: { name: turn.firstTool } } : turn.firstTool,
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

const mutating = /^(?:computer_(?:open|click|type|use|shell|calculate)|browser_(?:open|click|fill|press)|content_(?:open|draw))$/;

/** 道具の結果が「実行して確かめられた」ものか。エラーや未確認の起動は成功に数えない。 */
export function toolSucceeded(name: string, content: string) {
  const text = content.trim();
  if (!text || text === 'Tool failed' || /^computer\.\w+$/.test(text)) return false;
  if (name === 'computer_open') {
    try {
      const value = JSON.parse(text) as { unverified?: unknown; window?: unknown };
      if (value?.unverified || value?.window == null) return false;
    } catch { return false; }
  }
  if (name === 'computer_use' && /実行できませんでした|接続に失敗しました|確認できなかった|操作を確認できなかった/.test(text)) return false;
  return true;
}

export async function runOpenAI(turn: Turn, computerResult?: (name: string, content: string) => string | undefined) {
  const forDesktop = () => pcModel(turn.signal, turn);
  // 既定の Fireworks から直接 PC 操作を始める場合は、最初の推論から短い期限と切り替えを使う。
  let infer = computerResult || directDesktop(turn.profile,turn.tools) ? forDesktop() : undefined;
  const verify = turn.verify;
  // 確かめる対象の回は、道具の結果が出るまでモデルの言葉を外に出さない。
  // 成功した操作の後は黙る方針なので、実行できた操作の言葉は捨てる。
  let buffered = '';
  let anyTool = false, actionDone = false, beyondOpen = false, attemptedAction = false;
  const emitText = verify ? (text: string) => { buffered += text; } : (text: string) => turn.delta(text);
  const satisfied = () => {
    if (!verify) return true;
    if (!verify.actionOnly) return anyTool;
    return verify.openOnly ? actionDone : beyondOpen;
  };
  const messages: unknown[] = [
    { role: 'system', content: turn.system },
    ...turn.history.map(({ role, text }, index) => ({
      role, content: index === turn.history.length - 1 ? userContent(text, turn.images) : text,
    })),
  ];
  let retry = false;
  for (let round = 0; round < 24; round++) {
    turn.signal.throwIfAborted();
    // 切り替え前の途切れた返事や道具の引数を引き継がない。
    // 操作の依頼では、どの道具を使うかはモデルに任せ、道具を1つ以上呼ぶことだけを求める。
    const firstTool: Turn['firstTool'] = round === 0
      ? (verify?.actionOnly ? 'required' : turn.firstTool)
      : (retry ? 'required' : undefined);
    const current = { ...turn, delta: emitText, firstTool };
    const { text, calls } = infer
      ? await infer((connection, deadline) => complete({ ...current, ...connection, delta() {} }, messages, deadline, round > 0))
      : await complete(current, messages, undefined, round > 0);
    if (infer && text) emitText(text);
    if (!calls.length) {
      if (verify && !satisfied()) {
        if (retry) throw new AgentError('tool');
        retry = true;
        messages.push({ role: 'assistant', content: text || null });
        messages.push({ role: 'user', content: verify.actionOnly
          ? '操作はまだ実行・確認されていません。道具を呼んで実行し、結果を確かめてください。'
          : 'まだ道具で確かめていません。道具を呼んで結果を確かめてください。' });
        continue;
      }
      if (verify) {
        if (!verify.actionOnly && buffered) turn.delta(buffered);
        return;
      }
      return;
    }
    retry = false;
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
      if (!infer && turn.profile.baseUrl === DEFAULT_AGENT.baseUrl && [DEFAULT_AGENT.model, NEXUS_MODEL].includes(turn.profile.model) &&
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
      if (verify && mutating.test(call.function.name)) attemptedAction = true;
      if (verify && toolSucceeded(call.function.name, content)) {
        anyTool = true;
        if (mutating.test(call.function.name)) {
          actionDone = true;
          if (call.function.name !== 'computer_open') beyondOpen = true;
        } else if (verify.openOnly && attemptedAction && /^computer_(?:windows|elements|wait_until)$/.test(call.function.name)) {
          // 起動は未確認で返っても、窓の一覧で開いたことを確かめられたら成功とみなす。
          actionDone = true;
        }
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content });
    }
    // 依頼した操作を実行して確かめられたら、次の推論を待たずに終える（成功なら黙る）。
    if (verify?.actionOnly && satisfied()) return;
    // Chat Completions は tool の画像を受け取らない。全呼び出しに応答してから画像を渡す。
    if (images.length) messages.push({ role: 'user', content: userContent('道具から返った画像です。', images) });
  }
  throw new AgentError('tool');
}
