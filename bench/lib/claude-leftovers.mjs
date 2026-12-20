// 測定で走らせた Claude Code（Albireo の中の Claude Agent SDK）が、Albireo の外に残すものの片付け。
//
// Albireo は Claude Code に決まった環境変数しか渡さない（src/main/agents/claude.ts の environment()）ので、
// 置き場を変える（CLAUDE_CONFIG_DIR など）ことはベンチマークの側からはできない。記録は人の ~/.claude に書かれる。
// そこで、作業場所（cwd）がベンチマーク用の userData（<work>/run/ud-* と template-*）の下のものだけを、測定の終わりに消す。
//   ~/.claude/projects/<作業場所の名前>/            会話の記録（<会話の id>.jsonl・その下の子の記録）
//   ~/.claude/{session-env,file-history}/<会話の id>  会話ごとの置き場
//   ~/.claude/todos/<会話の id>-*.json
//   %LOCALAPPDATA%/claude-cli-nodejs/Cache/<作業場所の名前>/  MCP のログ
// 人のほかの会話には触らない：名前が「ベンチマーク用の作業場所」で始まる物と、そこから読んだ会話の id の物だけを消す。
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const CLAUDE = () => join(homedir(), '.claude');
const CACHE = () => join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'claude-cli-nodejs', 'Cache');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Claude Code が作業場所から置き場の名前を作るのと同じ形（英数字以外を - に） */
export const encodeCwd = (p) => p.replace(/[^a-zA-Z0-9]/g, '-');

/** Albireo の作業場所（<userData>/agent-work）の置き場の名前 */
export const projectName = (userData) => encodeCwd(join(userData, 'agent-work'));
export const claudeProjectDir = (userData) => join(CLAUDE(), 'projects', projectName(userData));

/** ベンチマーク用の作業場所の名前か（<run>/ud-* か <run>/template-* の agent-work） */
function benchName(name, run) {
  const heads = [encodeCwd(join(run, 'ud-')), encodeCwd(join(run, 'template-'))];
  return heads.some((h) => name.startsWith(h)) && name.endsWith('-agent-work');
}

const list = (dir) => { try { return readdirSync(dir); } catch { return []; } };

/** 置き場の名前（projects の下）から、消すものを集める */
function targetsOf(name) {
  const project = join(CLAUDE(), 'projects', name);
  const ids = list(project).filter((n) => n.endsWith('.jsonl')).map((n) => n.slice(0, -6))
    .concat(list(project).filter((n) => UUID.test(n)))   // 子の記録の置き場（<id>/subagents）
    .filter((id, i, a) => UUID.test(id) && a.indexOf(id) === i);
  const paths = [project, join(CACHE(), name)];
  for (const id of ids) {
    paths.push(join(CLAUDE(), 'session-env', id), join(CLAUDE(), 'file-history', id));
    for (const n of list(join(CLAUDE(), 'todos'))) if (n.startsWith(`${id}-`) && n.endsWith('.json')) paths.push(join(CLAUDE(), 'todos', n));
  }
  return { name, ids, paths: paths.filter((p) => existsSync(p)) };
}

/**
 * 片付けの対象を集める。userData を渡せばその 1 回分、run（<work>/run）を渡せばベンチマーク用の作業場所の全部。
 * 返り値 [{ name, ids, paths }]。消すのは removeTargets
 */
export function findLeftovers({ userData, run } = {}) {
  if (userData) return [targetsOf(projectName(userData))].filter((t) => t.paths.length);
  if (!run) return [];
  const names = new Set([...list(join(CLAUDE(), 'projects')), ...list(CACHE())].filter((n) => benchName(n, run)));
  return [...names].map(targetsOf).filter((t) => t.paths.length);
}

/** 集めたものを消す。消せなかったパスの数を返す（次の回にまた消す） */
export function removeTargets(targets) {
  let failed = 0;
  for (const t of targets) for (const p of t.paths) {
    try { rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { failed++; }
  }
  return failed;
}

/** 1 回分（userData）の Claude Code の残りを消す */
export const removeClaudeLeftovers = (userData) => removeTargets(findLeftovers({ userData }));
