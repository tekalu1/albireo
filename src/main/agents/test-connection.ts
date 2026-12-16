import { probeModel, type AgentInvoke, type AgentProfile } from '@shared/agent';
import { connect, noteFailure, readUsage, retry } from './connections';
import { AgentError, checkProviderError, checkResponseError } from './turn';
import { findClaude, usesClaude } from './claude-path';

type TestResult = AgentInvoke['agent:test']['res'];

// 試す候補だけを呼ぶ。履歴や道具を送らず、別の候補への切り替えもしない。
export async function testConnection(agent: AgentProfile | undefined, saveModel: (model: string, key: string) => void): Promise<TestResult> {
  if (!agent) return { ok: false, error: 'model', message: 'agent.error.model' };
  if (usesClaude(agent) && !findClaude()) {
    return { ok: false, error: 'net', message: 'agent.error.notInstalled' };
  }
  const signal = AbortSignal.timeout(20_000);
  try {
    const { profile, key } = await connect(agent, signal);
    let ms: number;
    if (!profile.baseUrl || profile.kind === 'codex' || profile.kind === 'opencode') {
      const run = profile.kind === 'claude-code' ? (await import('./claude')).runClaude : (await import('./cli')).runCli;
      const start = performance.now();
      await run({
        profile, key, signal, images: [], tools: [], system: 'Reply with OK.',
        history: [{ id: 'test', at: Date.now(), role: 'user', text: 'Hi' }],
        delta() {}, runTool: async () => [],
      });
      ms = performance.now() - start;
    } else {
      const messages = profile.kind !== 'openai-compatible';
      const native = profile.secretRef === 'ANTHROPIC_API_KEY';
      const base = messages ? profile.baseUrl.replace(/\/v1$/, '') + '/v1' : profile.baseUrl;
      const headers = new Headers({ 'Content-Type': 'application/json' });
      if (messages) headers.set('anthropic-version', '2023-06-01');
      if (native) headers.set('x-api-key', key);
      else headers.set('Authorization', 'Bearer ' + key);

      const request = async (path: string, body?: object) => {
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
      // 空欄の場合は connect で取得した一覧が鍵の確認も兼ねる。OpenRouter の一覧は公開。
      if (profile.secretRef === 'OPENROUTER_API_KEY') check(await request('/key'), 'key');
      else if (agent.model.trim()) check(await request('/models'), 'key');
      const start = performance.now();
      const result = await probeModel(profile.secretRef, profile.model, model => request(messages ? '/messages' : '/chat/completions', {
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
    const reason = issue.reason === 'key' || issue.reason === 'noKey' ? 'key' :
      issue.reason === 'model' ? 'model' : 'net';
    return { ok: false, error: reason, message: 'agent.error.' + reason };
  }
}
