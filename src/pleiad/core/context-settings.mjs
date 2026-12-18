// Albireo: Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0）の core/context-settings.mjs の、
// 指示ファイルと Skill の走査に使う部分を写したもの。MCP の読み方は Albireo では使わない。
// scanPlan の返す形は Pleiad と同じ { user, directory, mcp, skill }。

export const KINDS = ['instruction', 'skill', 'mcp'];
export const SOURCES = ['claude', 'codex'];
export const ALL_KIND_PLAN = { include: true, extraRoots: [], excludePaths: [] };

const normList = (value) => Array.isArray(value) ? value.filter(v => typeof v === 'string' && v.trim()) : [];
const kindPlan = (value) => {
  if (value == null) return { ...ALL_KIND_PLAN, extraRoots: [], excludePaths: [] };
  if (value === false) return { include: false, extraRoots: [], excludePaths: [] };
  if (typeof value !== 'object' || Array.isArray(value)) return { ...ALL_KIND_PLAN, extraRoots: [], excludePaths: [] };
  return {
    include: value.include !== false,
    extraRoots: normList(value.extraRoots),
    excludePaths: normList(value.excludePaths),
  };
};
const scopePlan = (value) => {
  const roots = normList(value?.roots);
  const kinds = Object.fromEntries(KINDS.map(kind => [kind, kindPlan(value?.kinds?.[kind])]));
  return { roots, kinds };
};

/** 走査の指定を正規の形にする。sources は走査に使う読み込み元（'claude' か 'codex'） */
export function scanPlan(settings = {}) {
  const source = settings.contextSource === 'codex' ? 'codex' : 'claude';
  const given = settings.plan && typeof settings.plan === 'object' ? settings.plan : {};
  const plan = {
    user: scopePlan(given.user),
    directory: scopePlan(given.directory),
    mcp: given.mcp && typeof given.mcp === 'object' ? given.mcp : {},
    skill: given.skill && typeof given.skill === 'object' ? given.skill : {},
  };
  for (const scope of ['user', 'directory']) {
    for (const sourceName of SOURCES) {
      // 使わない読み込み元は止める（Pleiad の形式では roots は { source: [...] }）
      if (sourceName !== source) plan[scope].roots = plan[scope].roots.filter(r => r !== sourceName);
    }
  }
  plan.sources = [source];
  return plan;
}
