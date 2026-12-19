// AI の作業場所と、そこに効く指示・Skill の読み込み。
// 読む場所の決まりは src/pleiad/ の写し（context-scan.mjs・context-session.mjs）を使い、
// 道具の形（load_skill・instructions_for_path）は Pleiad の pleiad_context に合わせる。
import { realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, dirname, resolve } from 'node:path';
import type { ToolDef, ToolResult } from '@shared/tools';
import { loadSettings, saveSettings } from './store/settings';
import { getTool, registerTool } from './tools/registry';
import { toolFailure } from './tools/result';
import { matchesGlobs, scanContext } from './computer/pleiad-host';
import { KINDS } from '../pleiad/core/context-settings.mjs';
import { workDir } from './agents/native';

export type ContextSource = 'claude' | 'codex';

interface Entry {
  id: string; kind: string; name?: string; description?: string; path: string; realPath: string; appliesTo: string | null;
  status: string; content?: string; hash: string; paths?: string[]; pathsBase?: string;
}

export const contextSource = (): ContextSource => loadSettings().contextSource === 'codex' ? 'codex' : 'claude';

/** Albireo が選ばせる読み方（Claude Code と同じ／Codex と同じ）だけを、Pleiad の scanContext の計画にする。MCP は Albireo では探さない */
const scanPlanFor = (source: ContextSource) => {
  const scope = { sources: [source], excludePaths: [] };
  const kinds = Object.fromEntries(KINDS.map(k => [k, k === 'mcp' ? null : scope]));
  return { user: { roots: [], kinds }, directory: { roots: [], kinds }, mcp: { disabled: [], prefer: {} }, skill: { prefer: {} } };
};
const scanAt = (cwd: string, source = contextSource()) => scanContext({ cwd, plan: scanPlanFor(source) });

/** 渡し済みの本文のハッシュ（同じ本文は繰り返さない。Pleiad の delivered と同じ考え） */
const delivered = new Map<string, string>();
const keyOf = (entry: Entry) => `${entry.kind}:${entry.id}`;
const mark = (entries: Entry[]) => { for (const entry of entries) delivered.set(keyOf(entry), entry.hash); };
const fresh = (entries: Entry[], full = false) => entries.filter(entry => full || delivered.get(keyOf(entry)) !== entry.hash);
/** AI の会話を新しく始めた・巻き戻したときに、渡し済みの控えを空にする（Pleiad の handoff / rewind と同じ） */
export const resetDelivered = (): void => { delivered.clear(); };

const jp = (lang: string) => lang !== 'en';
const allDirectories = (lang: string) => jp(lang) ? 'すべてのディレクトリ' : 'all directories';
const instructionsFrom = (lang: string, entry: Entry, content = entry.content ?? '') =>
  jp(lang)
    ? `${entry.path}の指示（適用範囲: ${entry.appliesTo ?? allDirectories(lang)}）:\n${content}`
    : `Instructions from ${entry.path} (applies to: ${entry.appliesTo ?? allDirectories(lang)}):\n${content}`;
const skillLine = (lang: string, entry: Entry) => jp(lang)
  ? `- ${entry.name}: ${entry.description ?? ''}（id: ${entry.id}、ディレクトリ: ${dirname(entry.realPath)}）`
  : `- ${entry.name}: ${entry.description ?? ''} (id: ${entry.id}, directory: ${dirname(entry.realPath)})`;

async function scanWorkspace(cwd = workDir(), source = contextSource()) {
  const scan = await scanAt(cwd, source);
  return {
    scan,
    instructions: scan.entries.filter(e => e.kind === 'instruction' && e.status === 'candidate' && typeof e.content === 'string') as Entry[],
    skills: scan.entries.filter(e => e.kind === 'skill' && e.status === 'candidate') as Entry[],
    conditional: scan.entries.filter(e => e.kind === 'instruction' && e.status === 'conditional') as Entry[],
  };
}

/** 最初の指示に入れる、作業場所までの指示と Skill の一覧 */
export async function workspacePrompt(lang: string, cwd = workDir(), source = contextSource()): Promise<string> {
  const found = await scanWorkspace(cwd, source);
  mark(found.instructions);
  const lines: string[] = [];
  if (jp(lang)) {
    lines.push(
      `現在の作業場所は ${cwd} です。シェルやファイルの道具の既定の場所はここです。作業場所を移るときは workspace_move を使います。`,
      '子孫のディレクトリにあるファイルを読む・編集する前に、その絶対パスで instructions_for_path ツールを呼ぶこと。返された指示は、示された適用範囲の中でだけ適用する。',
    );
    if (found.skills.length) lines.push('使える Skills の一覧です。本文は load_skill に id を渡して取得できます:', ...found.skills.map(s => skillLine(lang, s)));
  } else {
    lines.push(
      `The current working directory is ${cwd}. Shell and file tools use it by default. Use workspace_move to change it.`,
      'Before reading or editing files in descendant directories, call instructions_for_path with the absolute path. Apply returned instructions only within their stated scope.',
    );
    if (found.skills.length) lines.push('Available skills. Load the body with load_skill by id:', ...found.skills.map(s => skillLine(lang, s)));
  }
  if (found.instructions.length) lines.push(...found.instructions.map(entry => instructionsFrom(lang, entry)));
  return lines.filter(Boolean).join('\n\n');
}

let movedListener: (() => void) | undefined;
/** 作業場所が移ったときの処理（AI の会話の結び付きを切る。agents が登録する） */
export const onWorkspaceMove = (fn: () => void): void => { movedListener = fn; };

function absolutePath(input: unknown): string {
  let value = typeof input === 'string' ? input.trim() : '';
  if (value.startsWith('~')) value = homedir() + value.slice(1);
  return isAbsolute(value) ? resolve(value) : resolve(workDir(), value);
}

async function moveWorkspace(input: unknown, lang: string): Promise<ToolResult> {
  const target = absolutePath((input as { path?: unknown })?.path);
  const real = (() => {
    try {
      if (!statSync(target).isDirectory()) return null;
      return realpathSync.native(target);
    } catch { return null; }
  })();
  if (!real) {
    return toolFailure(jp(lang)
      ? `移れませんでした。フォルダーが存在しません: ${target}`
      : `Could not move. The folder does not exist: ${target}`);
  }
  const settings = loadSettings();
  saveSettings({ workspace: { ...(settings.workspace ?? {}), path: real } });
  movedListener?.();
  const prompt = await workspacePrompt(lang, real, contextSource());
  return (jp(lang) ? `作業場所を ${real} に移しました。\n\n` : `Moved the working directory to ${real}.\n\n`) + prompt;
}

function targetDirectory(id: string): string {
  const target = absolutePath(id);
  try { return statSync(target).isDirectory() ? target : dirname(target); } catch { return dirname(target); }
}

async function instructionsForPath(input: unknown, lang: string): Promise<ToolResult> {
  const id = String((input as { id?: unknown })?.id ?? '');
  if (!id.trim()) return toolFailure(jp(lang) ? 'id に絶対パスを渡してください。' : 'Pass an absolute path in id.');
  const full = Boolean((input as { full?: unknown })?.full);
  const target = absolutePath(id);
  const dir = targetDirectory(id);
  const scan = await scanAt(dir);
  let entries = scan.entries.filter(e => e.kind === 'instruction' && ['candidate', 'conditional'].includes(e.status)) as Entry[];
  let isFile = false;
  try { isFile = statSync(target).isFile(); } catch { isFile = /\.[^\\/]+$/.test(target); }
  entries = entries.filter(entry => {
    if (entry.status !== 'conditional') return true;
    return isFile && entry.paths?.length && entry.pathsBase ? matchesGlobs(entry.paths, entry.pathsBase ?? workDir(), target) : false;
  });
  const show = fresh(entries, full);
  mark(show);
  if (!show.length) {
    return jp(lang)
      ? 'このパスに新しく適用される指示はありません。渡し済みの指示は変わっていません。'
      : 'There are no newly applicable instructions for this path. Instructions already provided are unchanged.';
  }
  return show.map(entry => instructionsFrom(lang, entry)).join('\n\n');
}

async function loadSkill(input: unknown, lang: string): Promise<ToolResult> {
  const id = String((input as { id?: unknown })?.id ?? '');
  const full = Boolean((input as { full?: unknown })?.full);
  const scan = await scanAt(workDir());
  const skill = scan.entries.find(e => e.kind === 'skill' && e.status === 'candidate' && (e.id === id || e.name === id)) as Entry | undefined;
  if (!skill) return toolFailure(jp(lang) ? `Skill が見つかりません: ${id}` : `Skill not found: ${id}`);
  const body = skill.content ?? '';
  if (!full && delivered.get(keyOf(skill)) === skill.hash) {
    return jp(lang)
      ? `Skill「${skill.name}」の本文は既に渡しています。ファイルが変わっていなければ繰り返しません。`
      : `The body of skill "${skill.name}" was already provided. It is not repeated unless the file changed.`;
  }
  delivered.set(keyOf(skill), skill.hash);
  return jp(lang)
    ? `Skill のディレクトリ: ${dirname(skill.realPath)}\n\n${body}`
    : `Skill directory: ${dirname(skill.realPath)}\n\n${body}`;
}

const properties = {
  type: 'object',
  properties: { id: { type: 'string' }, full: { type: 'boolean' } },
  required: ['id'],
  additionalProperties: false,
};

export function workspaceToolDefs(lang: string): ToolDef[] {
  const ja = jp(lang);
  return [
    {
      name: 'workspace_move',
      description: ja
        ? '作業場所（作業フォルダー）を移す。存在しないフォルダーへは移らない。移った先の指示と Skill の一覧を返す。'
        : 'Move the working directory. Refuses folders that do not exist. Returns the instructions and skill list for the new location.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string', description: ja ? '移る先のフォルダーのパス' : 'Path of the folder to move to' } },
        required: ['path'], additionalProperties: false,
      },
      run: input => moveWorkspace(input, lang),
    },
    {
      name: 'load_skill',
      description: ja
        ? '選んだ Skill に従う前に読み込む。スクリプトや参照はその Skill のディレクトリから見た相対パスで解決する。Skill は追加のツール権限を与えない。この会話で渡し済みの本文は、ファイルが変わっていなければ繰り返さない。全文が必要なら full: true を渡す。'
        : 'Load a skill before following it. Scripts and references are resolved relative to the skill directory. A skill grants no additional tool permissions. Content already provided in this conversation is not repeated unless the file changed; pass full: true for the full text.',
      inputSchema: properties,
      run: input => loadSkill(input, lang),
    },
    {
      name: 'instructions_for_path',
      description: ja
        ? '子孫のディレクトリで作業する前、またはパス指定の rule に当たるファイルを扱う前に、そこに適用される AGENTS.md / CLAUDE.md / .claude/rules の指示を取得する。id にはファイルまたはディレクトリの絶対パスを渡す。ファイルを指定すると、そのファイルに適用されるパス別の規則も取得できる。この会話で渡し済みの本文は、ファイルが変わっていなければ繰り返さない。全文が必要なら full: true を渡す。'
        : 'Before working in a descendant directory or handling a file matched by path-specific rules, get the AGENTS.md / CLAUDE.md / .claude/rules instructions that apply there. Pass the absolute path of a file or directory in id. For a file, path-specific rules applying to it are also returned. Content already provided in this conversation is not repeated unless the file changed; pass full: true for the full text.',
      inputSchema: properties,
      run: input => instructionsForPath(input, lang),
    },
  ];
}

let registered: string | undefined;
/** 道具を登録する（説明文は起動時の言語。本体の言語を切り替えても、走っている会話の道具は作り直さない） */
export function registerWorkspaceTools(lang: string): void {
  if (registered && getTool('workspace_move')) return;
  registered = lang;
  for (const def of workspaceToolDefs(lang)) registerTool(def);
}
