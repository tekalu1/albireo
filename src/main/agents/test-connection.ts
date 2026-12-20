import { API_PROVIDERS, endpointModel, shapeOf, modelRefused, probeModel, type AgentInvoke, type AgentProfile } from '@shared/agent';
import { connect, loginKind, noteFailure, noteModel, readUsage, retry } from './connections';
import { endpointProfile } from './endpoint';
import { AgentError, checkProviderError } from './turn';
import { findCli } from './claude-path';
import { noteLoginRejected, noteLoginWorked } from './cli-status';
import { CHECK_TIMEOUT_MS, PROBE_MAX_TOKENS, PROBE_RESPONSES_MAX_TOKENS } from '@shared/execution-limits';

type TestResult = AgentInvoke['agent:test']['res'];

/** カスタムの接続先が、その CLI の API の形の口を持つか。モデルの拒否と形の欠如を分ける */
async function shapeSupported(profile: AgentProfile, key: string, signal: AbortSignal): Promise<boolean> {
  const shape = shapeOf(profile);
  if (!shape) return true;
  const base = profile.baseUrl!.replace(/\/+$/, '');
  const model = endpointModel(profile);
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key };
  let url = base;
  let body: object;
  if (shape === 'messages') {
    url = base.replace(/\/v1$/, '') + '/v1/messages';
    headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
    body = { model, max_tokens: PROBE_MAX_TOKENS, messages: [{ role: 'user', content: 'Hi' }] };
  } else if (shape === 'responses') {
    url = base + '/responses';
    body = { model, input: 'Hi', max_output_tokens: PROBE_RESPONSES_MAX_TOKENS };
  } else {
    url = base + '/chat/completions';
    body = { model, messages: [{ role: 'user', content: 'Hi' }], max_tokens: PROBE_MAX_TOKENS };
  }
  const response = await fetch(url, { method: 'POST', redirect: 'error', signal, headers, body: JSON.stringify(body) });
  if (response.ok) { await response.body?.cancel(); return true; }
  const text = await response.text().catch(() => '');
  if ([404, 405].includes(response.status) && !modelRefused(response.status, text)) return false;
  checkProviderError(profile, response.status, text);
  return true;
}

// 試す候補だけを呼ぶ。履歴や道具を送らず、別の候補への切り替えもしない。
// value は保存前の鍵（カスタムの接続先・キーの入れ替えを保存前に確かめるとき）。
export async function testConnection(agent: AgentProfile | undefined, value?: string): Promise<TestResult> {
  if (!agent) return { ok: false, error: 'model', message: 'agent.error.model' };
  // CLI のエージェントは、その PC に入っていなければ試さない（ほかのエージェントに差し替えない）
  if (loginKind(agent.kind) && !findCli(agent.kind)) {
    return { ok: false, error: 'notInstalled', message: 'agent.error.notInstalled' };
  }
  const signal = AbortSignal.timeout(CHECK_TIMEOUT_MS);
  try {
    const { profile, key } = await connect(agent, signal, value);
    if (endpointProfile(profile) && !API_PROVIDERS[profile.secretRef ?? ''] && !(await shapeSupported(profile, key, signal))) {
      return { ok: false, error: 'shape', message: 'agent.error.shape' };
    }
    let ms: number;
    if (loginKind(profile.kind)) {
      const run = profile.kind === 'claude-code' ? (await import('./claude')).runClaude : (await import('./cli')).runCli;
      const start = performance.now();
      await run({
        profile, key, signal, images: [], tools: [], system: 'Reply with OK.',
        history: [{ id: 'test', at: Date.now(), role: 'user', text: 'Hi' }],
        delta() {}, runTool: async () => ({ parts: [] }),
      });
      ms = performance.now() - start;
      if (!endpointProfile(profile)) noteLoginWorked(profile.kind);
    } else {
      // Pleiad Agent（OpenAI 互換の口）。Anthropic の一覧だけは Anthropic の形の認証で読む
      const anthropic = profile.secretRef === 'ANTHROPIC_API_KEY';
      const base = profile.baseUrl!;
      const request = async (path: string, body?: object) => {
        const headers = new Headers({ 'Content-Type': 'application/json' });
        if (anthropic && !body) {
          headers.set('x-api-key', key);
          headers.set('anthropic-version', '2023-06-01');
        } else headers.set('Authorization', 'Bearer ' + key);
        const response = await fetch(base + path, {
          signal, headers, redirect: 'error',
          method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
        });
        readUsage(profile, response.headers);
        if (response.ok) { await response.body?.cancel(); return { status: response.status, body: '' }; }
        const text = await response.text().catch(() => '');
        // モデルを断られたときは、既定のモデルなら probeModel が次の候補を試す（判定は試し終えてから）
        if (!modelRefused(response.status, text)) checkProviderError(profile, response.status, text);
        return { status: response.status, body: text };
      };
      const check = ({ status, body }: { status: number; body: string }, stage: 'key' | 'model') => {
        if (status >= 200 && status < 300) return;
        if (stage === 'model' && modelRefused(status, body)) throw new AgentError('refused');
        if (status === 401 || (status === 403 && stage === 'key')) throw new AgentError('key');
        if (status === 402) throw new AgentError('limit');
        if (stage === 'model' && [400, 403, 404, 422].includes(status)) throw new AgentError('model');
        throw new AgentError('net');
      };
      // 空欄の場合は connect で取得した一覧が鍵の確認も兼ねる（Fireworks の空欄は既定のモデル）。OpenRouter の一覧は公開。
      if (profile.secretRef === 'OPENROUTER_API_KEY') check(await request('/key'), 'key');
      else if (agent.model.trim() || profile.secretRef === 'FIREWORKS_API_KEY') check(await request('/models'), 'key');
      const start = performance.now();
      // 既定のモデルなら、覚えたもの（connect が選んだもの）から候補を順に試し、通ったものを覚える
      const result = await probeModel(profile.secretRef, profile.model, model => request('/chat/completions', {
        model, messages: [{ role: 'user', content: 'Hi' }],
        ...(profile.secretRef === 'OPENAI_API_KEY' ? { max_completion_tokens: PROBE_MAX_TOKENS } : { max_tokens: PROBE_MAX_TOKENS }),
      }));
      check(result, 'model');
      ms = performance.now() - start;
      noteModel(profile.secretRef, key, result.model);
    }
    retry(profile);
    return { ok: true, ms: Math.round(ms) };
  } catch (error) {
    const issue = error instanceof AgentError ? error : new AgentError('net');
    noteFailure(agent, issue);
    if (issue.reason === 'billing' || issue.reason === 'limit') return { ok: false, error: issue.reason, message: issue.message };
    if (issue.reason === 'notInstalled') return { ok: false, error: 'notInstalled', message: 'agent.error.notInstalled' };
    const login = loginKind(agent.kind) && !agent.secretRef && !agent.baseUrl;
    if (login && issue.reason === 'key') noteLoginRejected(agent.kind);
    const reason = issue.reason === 'key' || issue.reason === 'noKey' ? (login ? 'login' : 'key') :
      issue.reason === 'model' || issue.reason === 'refused' ? 'model' : 'net';
    return { ok: false, error: reason, message: issue.reason === 'refused' ? issue.message : 'agent.error.' + reason };
  }
}
