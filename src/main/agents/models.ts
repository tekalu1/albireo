// モデルの一覧（設定の選ぶ欄。agent:models）。読めないとき・一覧を持たないエージェントは null（画面は ID を打つ）。
// 画面には投げない（どの失敗も null）。
import type { AgentInvoke } from '@shared/agent';
import { CHECK_TIMEOUT_MS } from '@shared/execution-limits';
import { findCli } from './claude-path';
import { agyModels, parseAgyModels } from './cli-status';
import { codexModels } from './codex-app';
import { copilotModels } from './copilot';
import { providerModels } from './connections';
import { endpointProfile } from './endpoint';

/**
 * Claude Code のモデルの別名（Pleiad の core/backends/claude-models.mjs の FALLBACK_MODELS と同じ語彙）。
 * 別名で渡すと Claude Code が実際の ID に解決する
 */
export const CLAUDE_ALIASES = ['fable', 'opus', 'sonnet', 'haiku'] as const;

type Req = AgentInvoke['agent:models']['req'];

async function list({ agent, value }: Req): Promise<string[] | null> {
  if (endpointProfile(agent)) return providerModels(agent, AbortSignal.timeout(CHECK_TIMEOUT_MS), value);
  switch (agent.kind) {
    case 'openai-compatible': return providerModels(agent, AbortSignal.timeout(CHECK_TIMEOUT_MS), value);
    case 'claude-code': return [...CLAUDE_ALIASES];
    case 'codex': {
      const file = findCli('codex');
      return file ? codexModels(file) : null;
    }
    case 'copilot': {
      // ACP の session/new が返す configOptions から読む（copilot.ts。起動に秒かかる）
      const file = findCli('copilot');
      return file ? copilotModels(file, CHECK_TIMEOUT_MS) : null;
    }
    case 'antigravity': {
      const file = findCli('antigravity');
      if (!file) return null;
      const r = await agyModels(file, CHECK_TIMEOUT_MS);
      if (!r.ran || r.code !== 0 || /sign in/i.test(r.out + r.err)) return null;
      // 一覧は stdout から読む。stdout に何も無いときだけ stderr も見る（Pleiad の listModels と同じ）
      const ids = parseAgyModels(r.out);
      return ids.length ? ids : parseAgyModels(r.out + '\n' + r.err);
    }
    default: return null;
  }
}

export async function agentModels(req: Req): Promise<AgentInvoke['agent:models']['res']> {
  try {
    const models = await list(req);
    return { models: models?.length ? models : null };
  } catch {
    return { models: null };
  }
}
