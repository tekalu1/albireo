import { DEFAULT_AGENT, NEXUS_MODEL } from '@shared/agent';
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
      tool_choice: turn.firstTool ? { type: 'function', function: { name: turn.firstTool } } : undefined,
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

/** 道具を一度も呼ばずに「しました」と報告する返事か（中身の判定ではなく、未実行の成功報告だけを見る）。 */
export function claimsSuccess(text: string) {
  const value = text.trim();
  if (!value || /[?？]\s*$/.test(value)) return false;
  return /(?:しました|しておきました|完了しました|終わりました|(?:描|開|書|入力|クリック|押|閉|切り替え|保存|追加|削除|起動)(?:き|し)ました|できました|done|completed|finished|i(?:'ve| have)? (?:opened|drawn|drew|written|wrote|typed|clicked|closed|saved|started))/i.test(value);
}

export async function runOpenAI(turn: Turn, computerResult?: (name: string, content: string) => string | undefined) {
  const forDesktop = () => pcModel(turn.signal, turn);
  // PC 操作の委譲では、最初の推論から短い期限と切り替えを使う。
  let infer = computerResult ? forDesktop() : undefined;
  const messages: unknown[] = [
    { role: 'system', content: turn.system },
    ...turn.history.map(({ role, text, context }, index) => {
      const content = role === 'assistant' && context ? (text ? text + '\n\n' + context : context) : text;
      return { role, content: index === turn.history.length - 1 ? userContent(content, turn.images) : content };
    }),
  ];
  const MAX_ROUNDS = 80;
  let anyTool = false;
  let retried = false;
  const toolLog: string[] = [];
  for (let round = 0; round < MAX_ROUNDS; round++) {
    turn.signal.throwIfAborted();
    // 道具をまだ一度も呼んでいない間だけ、未実行の成功報告を外に出さないよう本文を溜める。
    const buffered = !anyTool;
    let pending = '';
    const emit = buffered ? (text: string) => { pending += text; } : (text: string) => turn.delta(text);
    const current = { ...turn, delta: emit, firstTool: round === 0 ? turn.firstTool : undefined };
    const { text, calls } = infer
      ? await infer((connection, deadline) => complete({ ...current, ...connection, delta() {} }, messages, deadline, round > 0))
      : await complete(current, messages, undefined, round > 0);
    if (infer && text) emit(text);
    if (!calls.length) {
      if (!turn.firstTool && buffered && claimsSuccess(pending)) {
        if (!retried) {
          retried = true;
          messages.push({ role: 'assistant', content: pending || null });
          messages.push({ role: 'user', content: 'No tool has been called yet. If the user asked you to operate the PC, apps or browser, call the appropriate tool now, check the result, and only then reply. If no action is needed, answer directly without claiming an action.' });
          continue;
        }
        // 道具を呼ばずに成功を言い張る返事は外に出さない。
        return;
      }
      if (buffered && pending) turn.delta(pending);
      return;
    }
    if (buffered && pending) turn.delta(pending);
    anyTool = true;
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
      if (toolLog.length < 200) {
        toolLog.push(`${call.function.name}(${JSON.stringify(input).slice(0, 140)}) -> ${content.replace(/\s+/g, ' ').slice(0, 180)}`);
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content });
    }
    // Chat Completions は tool の画像を受け取らない。全呼び出しに応答してから画像を渡す。
    if (images.length) messages.push({ role: 'user', content: userContent('道具から返った画像です。', images) });
  }
  // 上限に達したら、何ができて何が残ったかを一言だけ言って終える。
  // 画像や長い履歴を送り直すと遅くなるので、道具の記録だけを短くまとめた依頼で要約する。
  turn.signal.throwIfAborted();
  const latest = turn.history.at(-1)?.text ?? '';
  const summaryMessages = [
    { role: 'system', content: 'You summarize a PC-operation turn in one short line. Reply in the language of the user request. No tools.' },
    { role: 'user', content: `User request:\n${latest}\n\nTool calls so far:\n${toolLog.join('\n')}\n\nTool-call limit reached. In one short line, say what was done and what remains.` },
  ];
  let summary = '';
  try {
    const result = await complete({ ...turn, tools: [], firstTool: undefined, delta(text) { summary += text; } },
      summaryMessages, AbortSignal.any([turn.signal, AbortSignal.timeout(20_000)]), true);
    summary = result.text || summary;
  } catch {
    turn.signal.throwIfAborted();
  }
  turn.signal.throwIfAborted();
  turn.delta(summary.trim() || (/[ぁ-んァ-ヶ一-龠]/.test(latest)
    ? '途中で止めました。続きはもう一度頼んでください。' : 'I stopped partway. Ask me again to continue.'));
}
