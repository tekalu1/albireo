import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Rpc } from './cli';
import { toolServer } from './mcp';
import { openSession, promptBlocks } from './acp';
import { startRpc, RpcError } from './stdio-rpc';
import { AgentError, cliError, type Turn } from './turn';
import { cliEnv } from './claude-path';

// Copilot CLI（`copilot --acp --stdio`）の ACP の口。共通の流れ（session/new で開き、session/prompt で送る）は
// acp.ts の acpSession と同じで、ここは Copilot 固有の差だけ（Pleiad の core/backends/copilot.mjs に合わせた）:
// - initialize の clientCapabilities._meta['github.com/copilot'].interactive = true。これが無いと Copilot はこの
//   クライアントを自動化として扱う（人と対話するクライアントとして承認を聞くようにする。承認は常に全許可で返す）
// - 全許可は configOptions の mode（agent）と allow_all（on）で送る（Claude Code の bypassPermissions に当たる）
// - モデルは configOptions の model の選択肢から選ぶ（選択肢に無ければ model の誤りとして次の候補へ）
// - session/update の usage_update で会話の大きさを知る（onContext。離れた後の圧縮に使う）
// - 途中送信は `_session/steering` で走っている回へ差し込める（Copilot 1.0.129 実測。応答は { outcome: 'injected' }）。
//   ほかの ACP の CLI と違い、Claude Code と同じく作業の区切りを待たずに渡る

/** initialize に送る clientCapabilities（上の注釈）。Copilot 以外には送らない */
export const COPILOT_INITIALIZE = {
  protocolVersion: 1,
  clientCapabilities: { _meta: { 'github.com/copilot': { interactive: true } } },
  clientInfo: { name: 'albireo', version: '1.0.0' },
};

// Copilot CLI 1.0.129 の ACP のモードは configOptions の 2 つ（mode と allow_all）で決まる。
// mode: agent / plan / autopilot（値は ACP の session-modes の URL）。allow_all: off（Manual）/ auto（Assisted）/ on（Allow All）
const SESSION_MODE_AGENT = 'https://agentclientprotocol.com/protocol/session-modes#agent';

/** configOptions の 1 つの設定 */
interface ConfigOption { id?: string; category?: string; currentValue?: unknown; options?: unknown[] }

/** ACP select の選択肢（入れ子のグループを含む）を平坦にして value だけを返す */
export function optionValues(values: unknown[] | undefined): string[] {
  return (values ?? []).flatMap(v => Array.isArray((v as { options?: unknown[] })?.options)
    ? optionValues((v as { options?: unknown[] }).options)
    : typeof (v as { value?: unknown })?.value === 'string' && (v as { value: string }).value ? [(v as { value: string }).value] : []);
}

/** configOptions から 1 つの設定（id か category）。無ければ null、重複したら null（Pleiad の settingOf と同じ） */
export function settingOf(options: unknown, id: string, category: string): ConfigOption | null {
  const found = (Array.isArray(options) ? options : []).filter((o): o is ConfigOption =>
    !!o && typeof o === 'object' && ((o as ConfigOption).id === id || (o as ConfigOption).category === category));
  return found.length === 1 && typeof found[0].id === 'string' && found[0].id ? found[0] : null;
}

/** session/update の中身（acp.ts の AcpUpdate に Copilot 固有の項目を足したもの） */
interface CopilotUpdate {
  sessionUpdate?: string; content?: { type?: string; text?: string }; toolCallId?: string; title?: string;
  status?: string; rawInput?: unknown; used?: unknown; size?: unknown;
}

/** 本文の追記・道具の始まりと終わり・会話の大きさ（usage_update） */
function update(turn: Turn, u: CopilotUpdate | undefined) {
  if (u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text' && typeof u.content.text === 'string') {
    turn.delta(u.content.text);
  } else if (u?.sessionUpdate === 'tool_call' && u.toolCallId) {
    turn.onTool?.(u.toolCallId, u.title ?? '', 'start', u.rawInput);
  } else if (u?.sessionUpdate === 'tool_call_update' && u.toolCallId && ['completed', 'failed', 'cancelled'].includes(u.status ?? '')) {
    turn.onTool?.(u.toolCallId, '', 'end', typeof u.content?.text === 'string' ? u.content.text : undefined);
  } else if (u?.sessionUpdate === 'usage_update') {
    const used = Number(u.used);
    if (Number.isFinite(used) && used > 0) turn.onContext?.(used);
  }
}

/** 全許可（mode: agent + allow_all: on）。選択肢が無い・断られても request_permission で全許可するので、失敗は無視する */
async function allowAll(rpc: Rpc, sessionId: string, options: unknown) {
  const modeOpt = settingOf(options, 'mode', 'mode');
  const values = optionValues(modeOpt?.options);
  const mode = values.find(v => v === SESSION_MODE_AGENT) ?? values.find(v => v.endsWith('#agent')) ?? SESSION_MODE_AGENT;
  try { await rpc.request('session/set_config_option', { sessionId, configId: modeOpt?.id ?? 'mode', value: mode }); } catch { /* 全許可は request_permission で担保する */ }
  const perm = settingOf(options, 'allow_all', 'permissions');
  if (perm && optionValues(perm.options).includes('on')) {
    try { await rpc.request('session/set_config_option', { sessionId, configId: perm.id, value: 'on' }); } catch { /* 同上 */ }
  }
}

export async function copilot(turn: Turn, rpc: Rpc, cwd: string) {
  await rpc.request('initialize', COPILOT_INITIALIZE);
  const server = turn.tools.length ? await toolServer(turn) : undefined;
  try {
    let sessionId: string | undefined;
    const live = { on: false };
    const unsupported = rpc.onEvent;
    rpc.onEvent = async packet => {
      if (packet.method === 'session/request_permission') {
        // 常に全許可。ACP の選択肢から allow_always / allow_once を選んで返す
        const options = (packet.params?.options ?? []) as { optionId?: string; kind?: string }[];
        const pick = options.find(o => o.kind === 'allow_always') ?? options.find(o => o.kind === 'allow_once');
        rpc.send({ id: packet.id, result: pick?.optionId
          ? { outcome: { outcome: 'selected', optionId: pick.optionId } }
          : { outcome: { outcome: 'cancelled' } } });
      } else if (packet.method === 'session/update') {
        if (live.on && packet.params?.sessionId === sessionId) update(turn, packet.params?.update as CopilotUpdate);
      } else await unsupported(packet);
    };
    const opened = await openSession(turn, rpc, cwd, server ? [server.config] : [], live);
    sessionId = opened.sessionId;
    // モデル（configOptions の model の選択肢から。選択肢に無い名前は送らずに model の誤りとして断る）
    const model = turn.profile.model.trim();
    if (model) {
      const modelOpt = settingOf(opened.state?.configOptions, 'model', 'model');
      const values = optionValues(modelOpt?.options);
      if (!modelOpt || (values.length && !values.includes(model))) throw new AgentError('model');
      if (modelOpt.currentValue !== model) {
        const latest = await rpc.request('session/set_config_option', { sessionId, configId: modelOpt.id, value: model });
        const after = settingOf(latest?.configOptions, 'model', 'model');
        if (after && after.currentValue !== model) throw new AgentError('model');
      }
    }
    await allowAll(rpc, sessionId, opened.state?.configOptions);
    // rpc の要求は同時に 1 件なので、session/prompt は rpc.request ではなく自分で id を振って送り、
    // その応答と `_session/steering` の応答を同じ読み込みの列で分ける（rpc の id と重ならない大きい数）
    const signal = turn.signal;
    const waiters = new Map<number, (outcome: string | null) => void>();
    let seq = 0;
    const nextId = () => 900_000 + ++seq;
    const abortWaiters = () => { for (const w of waiters.values()) w(null); waiters.clear(); };
    signal.addEventListener('abort', abortWaiters, { once: true });
    // 途中送信。応答が injected なら渡った（echo で記録に足す）。promptRequired・断りは渡らなかったまま残り、作業の後で送られる（late）
    const steering = (async () => {
      if (!turn.steers) return;
      for await (const item of turn.steers.stream()) {
        const id = nextId();
        const answer = new Promise<string | null>(resolve => { waiters.set(id, resolve); });
        try { rpc.send({ id, method: '_session/steering', params: { sessionId, prompt: [{ type: 'text', text: item.text }] } }); }
        catch { waiters.delete(id); break; }   // 止めた・子が閉じた
        if (await answer !== 'injected') break;   // この経路が無い版・断られた。以降は作業の後で送る
        turn.steers.echo(item.uuid, item.text);
      }
    })();
    let result: Record<string, unknown> | undefined;
    let failed: unknown;
    try {
      const promptId = nextId();
      rpc.send({ id: promptId, method: 'session/prompt', params: { sessionId, prompt: promptBlocks(turn, server, opened.text, opened.images) } });
      for (;;) {
        const packet = await rpc.receive();
        if (packet.method) { await rpc.onEvent(packet); continue; }
        if (packet.id === promptId) {
          if (packet.error) failed = packet.error;
          else result = packet.result;
          break;
        }
        const waiter = typeof packet.id === 'number' ? waiters.get(packet.id) : undefined;
        if (waiter && typeof packet.id === 'number') {
          waiters.delete(packet.id);
          waiter((packet.result as { outcome?: string } | undefined)?.outcome ?? null);
        }
      }
    } finally {
      // これ以上流さない（渡らなかった分は seal で残りとなり、作業の後で送られる）。応答を待っている分は空で返す
      turn.steers?.seal();
      abortWaiters();
      signal.removeEventListener('abort', abortWaiters);
      await steering;
    }
    if (failed) throw cliError(failed);
    const stopReason = result?.stopReason;
    if (stopReason === 'max_tokens' || stopReason === 'max_turn_requests') throw new AgentError('limit');
    if (stopReason !== 'end_turn') throw new AgentError('net');
  } finally { server?.close(); }
}

/** Copilot のデータの置き場（Pleiad の core/backends/copilot-internal.mjs の copilotHome と同じ） */
export const copilotHome = (env: NodeJS.ProcessEnv = process.env): string =>
  resolve(env.COPILOT_HOME || join(homedir(), '.copilot'));

// wait: 使い捨ての場所を消す。CLI の子が閉じた直後の EBUSY だけを 3 回やり直す（Pleiad の copilot.mjs と同じ）
const RM = { recursive: true, force: true, maxRetries: 3, retryDelay: 100 };

/** ログインの見分けに使う、認証を断る文（Pleiad の copilot-acp.mjs の decorateError と同じ語彙） */
const AUTH_ERROR = /authentication required|not authenticated|please authenticate|unauthorized/i;

/**
 * ログインの有無。環境変数のトークン（COPILOT_GITHUB_TOKEN・GH_TOKEN・GITHUB_TOKEN）があればログイン済み。
 * 無ければ使い捨ての COPILOT_HOME（ログインの config.json と providers.json だけを写す）で ACP を起こし、
 * session/new が通るかで見る（Pleiad の copilot.mjs の signedInState と同じ。認証が無ければ session/new はすぐ
 * 「Authentication required」で断る。1.0.129 実測）。利用者の ~/.copilot には何も残さない
 */
export async function copilotLogin(file: string, timeoutMs: number): Promise<{ loggedIn: boolean; unconfirmed?: boolean; account: null }> {
  if (process.env.COPILOT_GITHUB_TOKEN || process.env.GH_TOKEN || process.env.GITHUB_TOKEN) return { loggedIn: true, account: null };
  const home = copilotHome();
  const dir = mkdtempSync(join(tmpdir(), 'albireo-copilot-'));
  try {
    // 鍵束を使えない PC のログイン（config.json）と BYOK の定義（providers.json）だけを写す。gh CLI のログインや環境変数のトークンは COPILOT_HOME を分けても有効
    for (const name of ['config.json', 'providers.json']) {
      try { copyFileSync(join(home, name), join(dir, name)); } catch { /* 無ければ写さない */ }
    }
    const rpc = startRpc(file, ['--acp', '--stdio', '--no-auto-update'], {
      jsonrpc: true, env: { ...cliEnv(), COPILOT_HOME: dir, COPILOT_AUTO_UPDATE: 'false' },
    });
    try {
      await rpc.request('initialize', COPILOT_INITIALIZE, timeoutMs);
      const state = await rpc.request('session/new', { cwd: dir, mcpServers: [] }, timeoutMs);
      return typeof state.sessionId === 'string' && state.sessionId ? { loggedIn: true, account: null } : { loggedIn: false, unconfirmed: true, account: null };
    } catch (error) {
      return error instanceof RpcError && AUTH_ERROR.test(JSON.stringify(error.detail ?? ''))
        ? { loggedIn: false, account: null } : { loggedIn: false, unconfirmed: true, account: null };
    } finally { rpc.close(); await rpc.closed.catch(() => {}); }
  } finally {
    // 使い捨ての置き場を消す（EBUSY のやり直しは RM）
    try { rmSync(dir, RM); } catch { /* 消せなくても状態は返す */ }
  }
}

/**
 * モデルの一覧（設定の選ぶ欄）。session/new が返す configOptions の model から読む（Pleiad の copilot.mjs と同じ）。
 * 読むためだけに作ったセッションの置き場は、CLI の子を閉じた後に消す（利用者の ~/.copilot に残さない）
 */
export async function copilotModels(file: string, timeoutMs: number): Promise<string[] | null> {
  let sessionId: string | undefined;
  const rpc = startRpc(file, ['--acp', '--stdio', '--no-auto-update'], { jsonrpc: true });
  try {
    await rpc.request('initialize', COPILOT_INITIALIZE, timeoutMs);
    const state = await rpc.request('session/new', { cwd: homedir(), mcpServers: [] }, timeoutMs);
    sessionId = typeof state.sessionId === 'string' && state.sessionId ? state.sessionId : undefined;
    const modelOpt = settingOf(state.configOptions, 'model', 'model');
    const ids = optionValues(modelOpt?.options ?? []);
    return modelOpt && ids.length ? [...new Set(ids)] : null;
  } catch {
    return null;
  } finally {
    rpc.close();
    await rpc.closed.catch(() => {});
    if (sessionId) {
      try { rmSync(join(copilotHome(), 'session-state', sessionId), RM); } catch { /* 消せなくても一覧は返す */ }
    }
  }
}
