import { probeModel, type AgentInvoke, type AgentProfile } from '@shared/agent';
import { connect, loginKind, noteFailure, readUsage, retry } from './connections';
import { AgentError, checkProviderError, checkResponseError } from './turn';
import { findCli, findClaude, usesClaude } from './claude-path';
import { CHECK_TIMEOUT_MS } from '@shared/execution-limits';

type TestResult = AgentInvoke['agent:test']['res'];

// 試す候補だけを呼ぶ。履歴や道具を送らず、別の候補への切り替えもしない。
// value は保存前の鍵（カスタムの接続先・キーの入れ替えを保存前に確かめるとき）。
export async function testConnection(agent: AgentProfile | undefined, saveModel: (model: string, key: string) => void, value?: string): Promise<TestResult> {
  if (!agent) return { ok: false, error: 'model', message: 'agent.error.model' };
  if (usesClaude(agent) && !findClaude()) {
    return { ok: false, error: 'notInstalled', message: 'agent.error.notInstalled' };
  }
  if (!usesClaude(agent) && agent.kind !== 'openai-compatible' && !findCli(agent.kind)) {
    return { ok: false, error: 'notInstalled', message: 'agent.error.notInstalled' };
  }
  const signal = AbortSignal.timeout(CHECK_TIMEOUT_MS);
  try {
    const { profile, key } = await connect(agent, signal, value);
    let ms: number;
    const cliKind = profile.kind === 'codex' || profile.kind === 'opencode' ||
      profile.kind === 'antigravity' || profile.kind === 'devin' || profile.kind === 'grok';
    if (!profile.baseUrl || cliKind) {
      const run = profile.kind === 'claude-code' || profile.kind === 'fireworks' ? (await import('./claude')).runClaude : (await import('./cli')).runCli;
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
    if (issue.reason === 'notInstalled') return { ok: false, error: 'notInstalled', message: 'agent.error.notInstalled' };
    const reason = issue.reason === 'key' || issue.reason === 'noKey' ? (loginKind(agent.kind) ? 'login' : 'key') :
      issue.reason === 'model' ? 'model' : 'net';
    return { ok: false, error: reason, message: 'agent.error.' + reason };
  }
}
