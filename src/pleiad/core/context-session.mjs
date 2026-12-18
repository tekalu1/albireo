// Albireo: Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0）の core/context-session.mjs の nativeInstructionEntries を写したもの（commit 29a77fd7c）。
// 会話の操作（refresh・diff など）は Albireo では使わないため、写しの対象は nativeInstructionEntries とその部品だけ。
import { scanContext } from './context-scan.mjs';
import { KINDS, pathKey } from './context-settings.mjs';
import { agentOf } from './backends/agents.mjs';

/** エージェント任せのとき、そのエージェントが読む指示の探す形式（core/context-scan.mjs の sources） */
// エージェントが自分で読む読み込み元（エージェントの記述の contextSources）
const nativeSources = (agent) => agentOf(agent)?.contextSources ?? null;
/** エージェントの設定に MCP を登録できるエージェントと、その読み込み元（common は MCP を持たない） */
const mcpAgents = () => Object.entries(AGENTS).map(([id, a]) => [id, (a.contextSources ?? []).filter((s) => s !== 'common')]).filter(([, s]) => s.length);

/**
 * エージェント任せの指示の探索の正本。そのエージェントが読む規則（エージェントの記述の contextSources）で探し、
 * 行に本文（content）・実体のパス・ハッシュ・量（tokens）を残す。nativeInstructions の見積もりと、
 * 自分では読めない指示ファイルを Pleiad が渡すバックエンドの注入（antigravity のカスタムエージェント。issue #107）が使う
 */
export async function nativeInstructionEntries(cwd, agent, scanOptions = {}) {
  const sources = nativeSources(agent);
  if (!sources) return { cwd, agent, entries: null };
  const scope = { sources, excludePaths: [] };
  const kinds = Object.fromEntries(KINDS.map(k => [k, k === 'instruction' ? scope : null]));
  const scan = await scanContext({ cwd, plan: { user: { roots: [], kinds }, directory: { roots: [], kinds }, mcp: { disabled: [], prefer: {} }, skill: { prefer: {} } } }, scanOptions);
  const seen = new Set(), entries = [];
  for (const e of scan.entries) {
    if (e.kind !== 'instruction' || e.status !== 'candidate' || typeof e.content !== 'string') continue;
    // 作業場所が home だと、同じファイルがユーザーと作業場所の両方で見つかる（core/context-runtime.mjs の resolveRuntime と同じまとめ方）
    const key = `${pathKey(e.realPath ?? e.path)}:${e.appliesTo ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ id: e.id, name: e.name, path: e.path, scope: e.scope, appliesTo: e.appliesTo, tokens: e.tokens, hash: e.hash, content: e.content, realPath: e.realPath });
  }
  return { cwd: scan.cwd, agent, entries, diagnostics: scan.diagnostics, limited: scan.limited };
}
