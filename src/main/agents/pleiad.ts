// API の鍵で動く AI（Fireworks などの OpenAI 互換の接続先）を Pleiad Agent（github.com/OzEngineJP/pleiad-agent）で動かす。
//
// - Pleiad Agent のセッションを main プロセスの中で作る（createAgentSession）。Pleiad の bot と同じく、Pleiad Agent の道具
//   （シェル・ファイルの読み書き・検索・取得など）は切らずに渡し、Albireo の道具（PC 操作・ブラウザーなど）を足す。
// - 鍵は環境変数に置かない（Pleiad Agent のシェルは process.env をそのまま子に渡す）。モデルへの要求は hostProvider の
//   request で受け、ここで鍵を付けて送る。接続先の誤り（鍵・上限・請求・モデル）も、ここで Albireo の分類にする。
// - 作業中に足した頼み（steer.ts）は session.steer で渡し、次の区切りで折り込まれた知らせ（user.prompt.submitted の steer）で
//   「渡った」とする（claude.ts の echo の突き合わせと同じ）。止めたときは session.abort()。
// - 道具の回数・無応答の見張りは置かない（以前の openai.ts と同じ。止めるのは人だけ）。
import { LOCKING } from '../../pleiad/core/computer-use/tools.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { DEFAULT_AGENT } from '@shared/agent';
import { REQUEST_IMAGES } from '@shared/execution-limits';
import { captureScreen, SERVER_NAME } from '../computer';
import { checkChat, sendChat } from './connections';
import { readAgentSession, workDir, writeAgentSession } from './native';
import { AgentError, checkProviderError, modelId, promptOf, toolParts, type Part, type Turn } from './turn';

/** Pleiad Agent の MCP の道具の名前の形（mcp__<server>__<tool>）。Claude Code の道具の名前と同じ */
const PREFIX = `mcp__${SERVER_NAME}__`;

let primed = false;

/** Pleiad Agent の内部の形（src/core/types/message.mjs）のうち、ここで読む分 */
interface Block { kind: string; text?: string; mime?: string; dataBase64?: string; result?: { kind?: string; data?: { response?: { content?: unknown[] } } } }
interface Message { role: string; content: Block[] }
type ProviderArgs = { messages: Message[] } & Record<string, unknown>;

// 添付と道具の画像をまとめて数える。保存する会話は変えない。
export function boundImages(messages: Message[], remaining = REQUEST_IMAGES): Message[] {
  const keep = () => remaining-- > 0;
  const note = '[earlier image omitted to bound multimodal request size]';
  const out = messages.slice();
  for (let mi = out.length - 1; mi >= 0; mi--) {
    const message = out[mi];
    if (!Array.isArray(message?.content)) continue;
    let changed = false;
    const content = message.content.slice();
    for (let bi = content.length - 1; bi >= 0; bi--) {
      const block = content[bi];
      if (block?.kind === 'image' && typeof block.dataBase64 === 'string') {
        if (!keep()) { content[bi] = { kind: 'text', text: note }; changed = true; }
        continue;
      }
      const items = block?.kind === 'tool_result' && block.result?.kind === 'mcp' ? block.result.data?.response?.content : undefined;
      if (!Array.isArray(items)) continue;
      const next = items.slice();
      let dropped = false;
      for (let ii = next.length - 1; ii >= 0; ii--) {
        const item = next[ii] as { type?: string; data?: unknown };
        if (item?.type !== 'image' || typeof item.data !== 'string' || keep()) continue;
        next[ii] = { type: 'text', text: note };
        dropped = true;
      }
      if (!dropped) continue;
      const result = block.result!;
      content[bi] = { ...block, result: { ...result, data: { ...result.data, response: { ...result.data!.response, content: next } } } };
      changed = true;
    }
    if (changed) out[mi] = { ...message, content };
  }
  // runTurn が本文の直前に置く人の添付を、送るときだけ本文の末尾へ移す。
  const attachment = out.at(-2);
  const prompt = out.at(-1);
  if (attachment?.role === 'user' && prompt?.role === 'user' && attachment.content.some(b => b.kind === 'image')
    && attachment.content.every(b => b.kind === 'image' || b.text === note)) {
    out.splice(out.length - 2, 2, { ...prompt, content: [...prompt.content, ...attachment.content] });
  }
  return out;
}

/** Albireo の道具を、Pleiad Agent の MCP の道具の口（McpToolRegistry と同じ形）で渡す。プロセスの中で呼ぶ */
function toolRegistry(turn: Turn, screen: { pending: boolean; remember(parts: Part[]): boolean }) {
  const content = (parts: Part[]) => parts.map(part => part.type === 'text'
    ? { type: 'text', text: part.text }
    : { type: 'image', mimeType: part.mime, data: part.base64 });
  return {
    async start() {},
    getToolDefinitions: () => turn.tools.map(({ name, description, inputSchema }) => ({
      type: 'function', function: { name: PREFIX + name, description, parameters: inputSchema },
    })),
    isMcpTool: (name: string) => typeof name === 'string' && name.startsWith(PREFIX),
    async callTool(name: string, args: unknown) {
      const tool = name.slice(PREFIX.length);
      const execution = await turn.runTool(tool, args ?? {});
      if (screen.remember(execution.parts)) {
        const last = (args as { actions?: { action: string }[] } | null)?.actions;
        screen.pending = tool === 'computer_batch' && Array.isArray(last) && !['screenshot', 'zoom'].includes(last.at(-1)?.action ?? '');
      } else if (LOCKING.has(tool) || tool === 'computer_click' || tool === 'computer_type') screen.pending = true;
      return { content: content(execution.parts), ...(execution.isError ? { isError: true } : {}) };
    },
    async close() {},
  };
}

function text(content: unknown): string {
  return Array.isArray(content) ? content.map(b => (b as Block)?.kind === 'text' ? (b as Block).text ?? '' : '').join('') : '';
}

/** 道具の結果の文（Pleiad Agent の道具の結果の summary。無ければ全体を JSON で） */
function resultText(result: unknown): string | undefined {
  if (result == null) return undefined;
  if (typeof result === 'string') return result;
  const summary = (result as { summary?: unknown }).summary;
  return typeof summary === 'string' ? summary : JSON.stringify(result);
}

/** Pleiad Agent の設定と、鍵を付けて送る接続先（回と圧縮で同じものを使う） */
async function prepare({ profile, key, signal }: Pick<Turn, 'profile' | 'key' | 'signal'>) {
  const { createAgentSession, createMessage, primeDisplayToolAvailability } = await import('pleiad-agent');
  const { DEFAULT_SETTINGS } = await import('pleiad-agent/default-settings');
  const { hostProvider } = await import('pleiad-agent/adapters/stdio/model.mjs');
  signal.throwIfAborted();
  const base = (profile.baseUrl || DEFAULT_AGENT.baseUrl!).replace(/\/+$/, '');
  const model = modelId(profile.model);
  // 思考を切るのは Fireworks の既定の接続先だけ（ほかの接続先・モデルは reasoning_effort を受けないことがある）
  const reasoningEffort = base === DEFAULT_AGENT.baseUrl ? 'none' : undefined;
  const defaults = structuredClone(DEFAULT_SETTINGS);
  const settings = {
    ...defaults,
    defaultProvider: 'albireo',
    // 鍵は request で付ける。apiKeyEnv は設定の形のために置くだけで、読まない（環境変数には置かない）
    providers: { albireo: { type: 'openai', apiKeyEnv: 'ALBIREO_PROVIDED_BY_HOST', baseUrl: base, defaultModel: model,
      supportsVision: true, maxRetries: 0, ...(reasoningEffort && { reasoningEffort }) } },
    // 道具はすべて許可済み（Claude Code の bypassPermissions と同じ）
    approvalMode: 'full-auto',
    // 以前の openai.ts と同じく、道具の回数にも、応答や道具を待つ時間にも上限を置かない（0 は無し）。
    // 回を終えるのは、モデルが道具を呼ばずに返したときと、人が止めたとき（turn.signal）だけ
    tools: { ...defaults.tools, maxToolRounds: 0, turnIdleTimeoutMs: 0 },
    // 会話の中身は Albireo が userData に残す（native.ts。Pleiad Agent の保存は利用者の ~/.pleiad-agent に固定で、置き場を変えられないため）。
    // 記憶・手元の指示ファイル（AGENTS.md など）・skills は使わない
    session: { ...defaults.session, enabled: false },
    memory: { ...defaults.memory, enabled: false },
    context: { ...defaults.context, instructionScanners: [], skillScanners: [] },
  };
  if (!primed) {
    primed = true;
    // 使えない画面の道具の知らせを、Albireo のログに出す（最初のセッションの前に一度）
    primeDisplayToolAvailability({ settings, logger: (line: string) => console.warn('[agent]', line) });
  }

  // 接続先の誤りは request の中で Albireo の分類にし、回の後で投げ直す（Pleiad Agent の中で包まれても失わない）
  let failure: AgentError | undefined;
  const request = async (body: unknown, requestSignal?: AbortSignal) => {
    const response = await sendChat({ ...profile, baseUrl: base }, key, body as object, requestSignal ?? signal);
    try {
      await checkChat(profile, response);
    } catch (error) {
      if (error instanceof AgentError) failure = error;
      throw error;
    }
    return response;
  };
  const provider = hostProvider({ protocol: 'openai-compatible', model, vision: true, reasoningEffort, request });
  const runProviderImpl = (args: ProviderArgs) => provider({ ...args, messages: boundImages(args.messages) });
  return { createAgentSession, createMessage, settings, runProviderImpl, failure: () => failure };
}

/**
 * 結んだ会話を Pleiad Agent の圧縮（llm-summary。Pleiad の stdio の 'compact' と同じ）で詰め直し、残し直す。
 * 離れた後の圧縮（compaction.ts）から呼ぶ。会話の中身が無ければ何もしない
 */
export async function compactPleiad(setup: Pick<Turn, 'profile' | 'key' | 'signal'>, sessionId: string): Promise<boolean> {
  const saved = readAgentSession(sessionId);
  if (!saved) return false;
  const { createAgentSession, settings, runProviderImpl, failure } = await prepare(setup);
  const session = await createAgentSession({ settings, cwd: workDir(), sessionId, wake: false, messages: saved });
  session.runProviderImpl = runProviderImpl;
  const result = await session.compact({ strategy: 'llm-summary', runProviderImpl, signal: setup.signal });
  setup.signal.throwIfAborted();
  const issue = failure();
  if (issue) throw issue;
  if (result?.compacted) writeAgentSession(sessionId, session.messages);
  return !!result?.compacted;
}

// 自動撮影は会話に保存しない。続きの回との比較には直前の指紋だけを残す。
let previousScreen: { sessionId: string; digest: string } | undefined;

export async function runPleiad(turn: Turn) {
  const { signal } = turn;
  const { createAgentSession, createMessage, settings, runProviderImpl, failure } = await prepare(turn);
  const throwFailure = () => { const issue = failure(); if (issue) throw issue; };

  const message = (role: string, value: string, images: string[] = []) => createMessage({
    role, sessionId, content: [
      ...(value ? [{ kind: 'text', text: value }] : []),
      ...images.map(url => {
        const [, mime, dataBase64] = /^data:([^;]+);base64,(.*)$/s.exec(url) ?? [];
        return { kind: 'image', mime, dataBase64 };
      }),
    ],
  });
  // 前の回の会話の中身があれば続ける（Pleiad が Pleiad Agent を resume で開くのと同じ）。無ければ新しく始めて引き継ぐ
  const saved = turn.resume ? readAgentSession(turn.resume.id) : null;
  const resume = saved ? turn.resume : undefined;
  const sessionId = resume?.id ?? randomUUID();
  const images = resume ? resume.images : turn.images;
  const screenshot = turn.tools.some(t => t.name === 'screenshot');
  const messages = [
    // 最初に system を置くと、Pleiad Agent の既定の system は作られない。続けるときも、その回の system に替える
    // （Pleiad の refreshSystemPromptOnResume と同じ）
    message('system', turn.system),
    ...(saved ?? []).filter(m => !((m as Message)?.role === 'system' && !(m as { compacted?: boolean }).compacted)),
    // 中断の後に添える文（interrupt-stops.ts）は、人の発言とは別の入力にして前に置く（Pleiad の codex.mjs と同じ）
    ...(turn.note ? [message('user', turn.note)] : []),
    // 添付の画像は、頼みの直前に同じ人の発言として置く（runTurn は本文だけを受ける）
    ...(images.length ? [message('user', '', images)] : []),
  ];
  turn.onSession?.(sessionId);

  // 自動撮影も道具が返した画像も、この回の間だけ最後の 1 枚を覚える。
  let latest: Block | undefined;
  let label = '';
  let unchanged = false;
  const screen = {
    pending: turn.initialScreen?.needed === true && !images.length,
    remember(parts: Part[]) {
      const image = parts.findLast(p => p.type === 'image');
      if (!image) return false;
      label = parts.find(p => p.type === 'text')?.text.split('\n')[0] ?? 'Screen';
      const digest = createHash('sha256').update(label).update(image.base64).digest('hex');
      unchanged = previousScreen?.sessionId === sessionId && previousScreen.digest === digest;
      previousScreen = { sessionId, digest };
      latest = { kind: 'image', mime: image.mime, dataBase64: image.base64 };
      return true;
    },
  };
  let initialCapture = screen.pending ? turn.initialScreen?.capture : undefined;
  // 直前の操作が複数あっても、次の要求を作るときに一度だけ撮る。要約や接続試験では撮らない。
  const withScreen = async (args: ProviderArgs) => {
    if (!screenshot || turn.compact || (!turn.prompt && !resume)) return runProviderImpl(args);
    if (!latest && !screen.pending) return runProviderImpl(args);
    if (screen.pending) {
      signal.throwIfAborted();
      const capture = initialCapture;
      initialCapture = undefined;
      const result = await Promise.resolve(capture ?? captureScreen(signal)).catch(() => null);
      signal.throwIfAborted();
      screen.pending = !screen.remember(result ? toolParts(result) : []);
    }
    let text = label;
    if (screen.pending) text = 'Screen capture failed. Any image shown is from before this action.';
    else if (unchanged) text += '\nScreen unchanged since the last action.';
    unchanged = false;
    const current = { role: 'user', content: [{ kind: 'text', text }, ...(latest ? [latest] : [])] };
    // runProviderImpl の boundImages が履歴の古い画像を除く。初回の撮影失敗時にも古い画像は送らない。
    const history = latest ? args.messages : boundImages(args.messages, 0);
    return runProviderImpl({ ...args, messages: [...history, current] });
  };
  const session = await createAgentSession({
    settings, cwd: workDir(), sessionId, wake: false, messages, mcpRegistry: toolRegistry(turn, screen),
  });
  // 会話の詰め直し（長くなったときの要約）も、同じ鍵の経路で呼ぶ
  session.runProviderImpl = runProviderImpl;

  let produced = false;
  /** 道具の入力（予定の知らせにだけ載る）。始まりの知らせで onTool に渡す */
  const args = new Map<string, unknown>();
  let pump: Promise<void> | undefined;
  const steers = turn.steers;
  const handlers: [string, (event: Record<string, unknown>) => void][] = [
    ['assistant.message.delta', event => {
      const delta = event.deltaText;
      if (typeof delta !== 'string' || !delta) return;
      produced = true;
      turn.delta(delta);
    }],
    ['tool.call.scheduled', event => { produced = true; args.set(String(event.toolCallId), event.args); }],
    // Pleiad Agent の道具（シェル・ファイルなど）の始まりと終わり（Albireo の道具は runTool の側で数える）
    ['tool.call.started', event => {
      const id = String(event.toolCallId);
      if (typeof event.name === 'string' && !event.name.startsWith(PREFIX)) turn.onTool?.(id, event.name, 'start', args.get(id));
      args.delete(id);
    }],
    ['tool.call.completed', event => { turn.onTool?.(String(event.toolCallId), '', 'end', resultText(event.result)); }],
    // 会話の今の大きさ（OpenAI 互換の prompt_tokens。キャッシュの読みを含む）
    ['usage.recorded', event => { if (typeof event.inputTokens === 'number' && event.inputTokens > 0) turn.onContext?.(event.inputTokens); }],
    ['user.prompt.submitted', event => {
      // 区切りで折り込まれた途中送信（渡った）。最初の頼みの知らせで、流し込みを始める
      if (event.steer) { screen.pending = true; steers?.echo(event.clientMessageId as string | undefined, text(event.content)); return; }
      if (!steers || pump) return;
      pump = (async () => {
        // 渡せなかった分（回が終わった後・中断で捨てられた分）は流し込み済みのまま残り、rest() で後から送る・保留にする
        for await (const item of steers.stream()) if (item.text) session.steer(item.text, { clientMessageId: item.uuid });
      })();
    }],
  ];
  for (const [type, fn] of handlers) session.events.on(type, fn);
  // 止めたら、応答の取り消しを先に伝えてから会話を残す（次の回はこの続きから。途中までの道具の結果も見える）。
  // 止めた後に実行が片付くのは待たない（続けてすぐ送っても、ここで残した会話で続く。結果の戻らなかった道具は Pleiad Agent が埋める）
  const abort = () => { session.abort(); writeAgentSession(sessionId, session.messages); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    let result: { error?: { code?: string; message?: string } } | undefined;
    try {
      result = await session.runTurn(resume ? resume.prompt : promptOf(turn), { runProviderImpl: withScreen });
    } catch (error) {
      signal.throwIfAborted();
      throwFailure();
      if (error instanceof AgentError) throw error;
      // 流れの途中の誤り（SSE の error）は、本文から上限・請求・画像の誤りを拾う（以前の openai.ts と同じ）
      const { status, code, message: detail } = (error ?? {}) as { status?: unknown; code?: unknown; message?: unknown };
      checkProviderError(turn.profile, Number(status ?? code), String(detail ?? ''));
      throw new AgentError('net');
    }
    signal.throwIfAborted();
    throwFailure();
    // 道具の回数の上限・書くと言って書かない繰り返しの打ち切りなど、Pleiad Agent が回を止めた
    if (result?.error) throw new AgentError('tool');
    // 1 回目から何も返らない（本文も道具も無い）のは、接続先の失敗として扱う（以前の openai.ts と同じ）
    if (!produced) throw new AgentError('net');
    steers?.seal();
  } finally {
    signal.removeEventListener('abort', abort);
    for (const [type, fn] of handlers) session.events.off(type, fn);
    // ここまでの会話を残す（次の回はこの続きから）。止めた回は止めた時点で残してあり、遅れて片付いた後の中身で上書きしない
    if (!signal.aborted) writeAgentSession(sessionId, session.messages);
    await session.mcpRegistry?.close?.().catch(() => {});
  }
  await pump;
}
