import { probeModel, type AgentInvoke, type AgentProfile } from '@shared/agent';
import { connect, loginKind, noteFailure, readUsage, retry } from './connections';
import { AgentError, checkProviderError, checkResponseError } from './turn';
import { findCli } from './claude-path';
import { noteLoginRejected, noteLoginWorked } from './cli-status';
import { CHECK_TIMEOUT_MS } from '@shared/execution-limits';

type TestResult = AgentInvoke['agent:test']['res'];

// 試す候補だけを呼ぶ。履歴や道具を送らず、別の候補への切り替えもしない。
// value は保存前の鍵（カスタムの接続先・キーの入れ替えを保存前に確かめるとき）。
export async function testConnection(agent: AgentProfile | undefined, saveModel: (model: string, key: string) => void, value?: string): Promise<TestResult> {
  if (!agent) return { ok: false, error: 'model', message: 'agent.error.model' };
  // CLI のエージェントは、その PC に入っていなければ試さない（ほかのエージェントに差し替えない）
  if (loginKind(agent.kind) && !findCli(agent.kind)) {
    return { ok: false, error: 'notInstalled', message: 'agent.error.notInstalled' };
  }
  const signal = AbortSignal.timeout(CHECK_TIMEOUT_MS);
  try {
    const { profile, key } = await connect(agent, signal, value);
    let ms: number;
    if (loginKind(profile.kind)) {
      const run = profile.kind === 'claude-code' ? (await import('./claude')).runClaude : (await import('./cli')).runCli;
      const start = performance.now();
      await run({
        profile, key, signal, images: [], tools: [], system: 'Reply with OK.',
        history: [{ id: 'test', at: Date.now(), role: 'user', text: 'Hi' }],
        delta() {}, runTool: async () => [],
      });
      ms = performance.now() - start;
      noteLoginWorked(profile.kind);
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
        // 403 の判定だけは probeModel による Nexus の試行後に行う。
        if (!response.ok && response.status !== 403) await checkResponseError(profile, response);
        else await response.body?.cancel();
        return response.status;
      };
      const check = (status: number, stage: 'key' | 'model') => {
        if (status >= 200 && status < 300) return;
        if (status === 403) checkProviderError(profile, status);
        if (status === 401 || (status === 403 && stage === 'key')) throw new AgentError('key');
        if (status === 402) throw new AgentError('limit');
        if (stage === 'model' && [400, 403, 404, 422].includes(status)) throw new AgentError('model');
        throw new AgentError('net');
      };
      // 空欄の場合は connect で取得した一覧が鍵の確認も兼ねる（Fireworks の空欄は既定のモデル）。OpenRouter の一覧は公開。
      if (profile.secretRef === 'OPENROUTER_API_KEY') check(await request('/key'), 'key');
      else if (agent.model.trim() || profile.secretRef === 'FIREWORKS_API_KEY') check(await request('/models'), 'key');
      const start = performance.now();
      const result = await probeModel(profile.secretRef, profile.model, model => request('/chat/completions', {
        model, messages: [{ role: 'user', content: 'Hi' }],
        ...(profile.secretRef === 'OPENAI_API_KEY' ? { max_completion_tokens: 1 } : { max_tokens: 1 }),
      }));
      check(result.status, 'model');
      ms = performance.now() - start;
      if (result.model !== profile.model) saveModel(result.model, key);
    }
    retry(profile);
    return { ok: true, ms: Math.round(ms) };
  } catch (error) {
    const issue = error instanceof AgentError ? error : new AgentError('net');
    noteFailure(agent, issue);
    if (issue.reason === 'billing' || issue.reason === 'limit') return { ok: false, error: issue.reason, message: issue.message };
    if (issue.reason === 'notInstalled') return { ok: false, error: 'notInstalled', message: 'agent.error.notInstalled' };
    const login = loginKind(agent.kind);
    if (login && issue.reason === 'key') noteLoginRejected(agent.kind);
    const reason = issue.reason === 'key' || issue.reason === 'noKey' ? (login ? 'login' : 'key') :
      issue.reason === 'model' ? 'model' : 'net';
    return { ok: false, error: reason, message: 'agent.error.' + reason };
  }
}
