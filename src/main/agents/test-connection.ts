import type { AgentInvoke, AgentProfile } from '@shared/agent';
import { connect, noteFailure, readUsage, retry } from './connections';
import { AgentError } from './turn';
import { findClaude, usesClaude } from './claude-path';

type TestResult = AgentInvoke['agent:test']['res'];

// 試す候補だけを呼ぶ。履歴や道具を送らず、別の候補への切り替えもしない。
export async function testConnection(agent: AgentProfile | undefined): Promise<TestResult> {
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
        await response.body?.cancel();
        if (response.ok) return;
        if ([401, 403].includes(response.status)) throw new AgentError('key');
        if ([402, 429].includes(response.status)) throw new AgentError('limit');
        if (body && [400, 404, 422].includes(response.status)) throw new AgentError('model');
        throw new AgentError('net');
      };
      // 空欄の場合は connect で取得した一覧が鍵の確認も兼ねる。OpenRouter の一覧は公開。
      if (profile.secretRef === 'OPENROUTER_API_KEY') await request('/key');
      else if (agent.model.trim()) await request('/models');
      const start = performance.now();
      await request(messages ? '/messages' : '/chat/completions', {
        model: profile.model, messages: [{ role: 'user', content: 'Hi' }],
        ...(profile.secretRef === 'OPENAI_API_KEY' ? { max_completion_tokens: 1 } : { max_tokens: 1 }),
      });
      ms = performance.now() - start;
    }
    retry(profile);
    return { ok: true, ms: Math.round(ms) };
  } catch (error) {
    const issue = error instanceof AgentError ? error : new AgentError('net');
    noteFailure(agent, issue);
    const reason = issue.reason === 'key' || issue.reason === 'noKey' ? 'key' :
      issue.reason === 'model' || issue.reason === 'limit' ? 'model' : 'net';
    return { ok: false, error: reason, message: 'agent.error.' + reason };
  }
}
