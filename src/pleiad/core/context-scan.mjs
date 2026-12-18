// Albireo: Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0）の core/context-scan.mjs の、
// Claude Code / Codex の指示ファイルと Skill の走査に使う部分を写したもの。外部 MCP の走査は Albireo では使わない。
// 状態（candidate / shadowed / conditional / excluded）と、@path の読み込み・paths 付き rules の扱いは Pleiad と同じ。
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { scanPlan } from './context-settings.mjs';

export const SCAN_MAX_FILE = 256 * 1024;
export const SCAN_MAX_TOTAL = 4 * 1024 * 1024;
export const SCAN_MAX_ENTRIES = 1000;
const FRONTMATTER = /^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/;
const IMPORT_DEPTH_MAX = 5;
const OP_MAX = 5000;
const DIAG_MAX = 100;

const digest = text => crypto.createHash('sha256').update(text).digest('hex');
export const pathKey = p => process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p);
export const containsPath = (parent, child) => {
  if (!parent || !child) return false;
  const rel = path.relative(pathKey(parent), pathKey(child));
  return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel));
};
export const stripFrontmatter = text => text.replace(FRONTMATTER, '');

/** 1 件の指定（文字）か並びを glob の配列にする。配列でなければ null */
export const globList = value => {
  const list = Array.isArray(value) ? value : [value];
  const out = list.filter(v => typeof v === 'string' && v.trim()).map(v => v.trim());
  return out.length ? out : null;
};
export function globRegExp(glob) {
  const g = glob.replace(/\\/g, '/');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        while (g[i + 1] === '*') i++;
        if (g[i + 1] === '/') { re += '(?:.*\/)?'; i++; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '[') {
      const end = g.indexOf(']', i + 1);
      if (end > i + 1) { re += g.slice(i, end + 1); i = end; } else re += '\\[';
    } else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}
export function matchesGlobs(file, base, patterns) {
  const rel = path.relative(base, file).replace(/\\/g, '/');
  return patterns.some(p => {
    const slash = p.includes('/');
    const target = slash ? rel : path.basename(file);
    return globRegExp(p).test(target) || (!slash && globRegExp('**/' + p).test(rel));
  });
}

/** SKILL.md / rules の frontmatter のうち、走査が読む単純な形（key: 文字・配列）を読む */
function simpleYamlMap(text) {
  const out = {};
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s/.test(line) && current && /^\s*-\s+/.test(line)) {
      if (!Array.isArray(out[current])) out[current] = [];
      out[current].push(line.replace(/^\s*-\s+/, '').trim().replace(/^['"]|['"]$/g, ''));
      continue;
    }
    const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!m) { current = null; continue; }
    const [, key, raw] = m;
    current = key;
    const value = raw.trim();
    if (!value) { out[key] = []; continue; }
    if (value.startsWith('[') && value.endsWith(']')) {
      out[key] = value.slice(1, -1).split(',').map(v => v.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
    } else out[key] = value.replace(/^['"]|['"]$/g, '');
  }
  return out;
}

/** 全体の指示ファイルの場所（Pleiad の userInstructionPaths） */
export function userInstructionPaths({ home = os.homedir(), claudeHome = process.env.CLAUDE_CONFIG_DIR ?? path.join(home, '.claude'),
  codexHome = process.env.CODEX_HOME ?? path.join(home, '.codex') } = {}) {
  return { claude: path.join(claudeHome, 'CLAUDE.md'), codex: path.join(codexHome, 'AGENTS.md') };
}

/**
 * cwd に効く指示と Skill を走査する。settings.contextSource は 'claude' か 'codex'。
 * 返す entries の形は Pleiad の scanContext と同じ（kind/path/realPath/scope/appliesTo/status/content/hash/name/description）。
 */
export async function scanContext(settings, { home = os.homedir(), claudeHome = process.env.CLAUDE_CONFIG_DIR ?? path.join(home, '.claude'),
  codexHome = process.env.CODEX_HOME ?? path.join(home, '.codex') } = {}) {
  const cwd = path.resolve(settings.cwd);
  const source = scanPlan(settings).sources[0];
  const userInstructions = userInstructionPaths({ home, claudeHome, codexHome });
  const entries = [], diagnostics = [], searched = [], cache = new Map();
  let bytes = 0, operations = 0, limited = false;
  const problem = (file, reason, code) => ({ path: file, reason, ...(code ? { code } : {}) });
  const issue = (file, reason, code) => {
    if (diagnostics.length < DIAG_MAX && !diagnostics.some(d => d.path === file && d.reason === reason)) diagnostics.push(problem(file, reason, code));
  };
  const budget = () => {
    if (++operations > OP_MAX || bytes >= SCAN_MAX_TOTAL || entries.length >= SCAN_MAX_ENTRIES) {
      if (!limited) diagnostics.push(problem(cwd, 'limitReached'));
      limited = true;
      return false;
    }
    return true;
  };
  async function read(file) {
    if (!budget()) return null;
    const key = pathKey(file);
    if (cache.has(key)) return cache.get(key);
    try {
      const stat = await fs.stat(file);
      if (!stat.isFile()) return null;
      if (stat.size > SCAN_MAX_FILE || bytes + stat.size > SCAN_MAX_TOTAL) { issue(file, 'tooLarge'); return null; }
      const handle = await fs.open(file, 'r');
      let body;
      try {
        const b = Buffer.alloc(SCAN_MAX_FILE + 1);
        const r = await handle.read(b, 0, b.length, 0);
        body = b.subarray(0, r.bytesRead);
      } finally { await handle.close(); }
      if (body.length > SCAN_MAX_FILE) { issue(file, 'tooLarge'); return null; }
      bytes += body.length;
      const result = { text: body.toString('utf8').replace(/^\uFEFF/, ''), real: await fs.realpath(file), bytes: body.length };
      cache.set(key, result);
      return result;
    } catch (e) {
      if (!['ENOENT', 'ENOTDIR'].includes(e.code)) issue(file, 'fileUnreadable', e.code);
      return null;
    }
  }
  async function list(dir) {
    if (!budget()) return [];
    try { return (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name)); }
    catch (e) { if (!['ENOENT', 'ENOTDIR'].includes(e.code)) issue(dir, 'dirUnreadable', e.code); return []; }
  }

  const ancestors = [];
  let root = cwd;
  for (let dir = cwd; ; dir = path.dirname(dir)) {
    ancestors.unshift(dir);
    try { await fs.stat(path.join(dir, '.git')); root = dir; break; } catch { /* 上へ進む */ }
    if (path.dirname(dir) === dir) { ancestors.splice(0, ancestors.length, cwd); break; }
  }

  function add(data, file, ctx, { kind, name, status = 'candidate', ...more }) {
    const id = digest([kind, pathKey(data.real), ctx.appliesTo ? pathKey(ctx.appliesTo) : '', name ?? ''].join('\0')).slice(0, 24);
    const same = entries.find(e => e.id === id && e.status !== 'excluded');
    if (same) {
      if (status === 'shadowed') same.status = status;
      if (!same.origins.some(o => o.path === file && o.source === ctx.source && o.scope === ctx.scope)) same.origins.push({ path: file, source: ctx.source, scope: ctx.scope });
      return same;
    }
    const item = { id, kind, name, path: file, realPath: data.real, scope: ctx.scope, appliesTo: ctx.appliesTo,
      origins: [{ path: file, source: ctx.source, scope: ctx.scope }], status, bytes: data.bytes, hash: digest(data.text), ...more };
    entries.push(item);
    return item;
  }

  async function instruction(file, ctx, status = 'candidate', depth = 0, chain = new Set(), extra = {}) {
    const data = await read(file);
    if (!data) return null;
    const item = add(data, file, ctx, { kind: 'instruction', status, content: stripFrontmatter(data.text), ...extra });
    if (!data.text.trim() || depth >= IMPORT_DEPTH_MAX) return item;
    if (chain.has(pathKey(data.real))) return item;
    const nextChain = new Set(chain).add(pathKey(data.real));
    const dir = path.dirname(file);
    // Claude Code の @path の読み込み。行の中の @… を辿り、読めたものは同じ適用範囲の指示として足す
    for (const match of data.text.matchAll(/(?:^|\s)@([^\s"'`]+)/g)) {
      const rel = match[1];
      if (!rel || rel.startsWith('@') || /^[a-z]+:/i.test(rel)) continue;
      const target = path.resolve(dir, rel);
      if (!containsPath(dir, target) && !containsPath(cwd, target)) continue;
      await instruction(target, ctx, 'candidate', depth + 1, nextChain, extra);
    }
    return item;
  }

  async function rules(dir, ctx, base) {
    searched.push({ path: dir, kind: 'instruction', ...ctx });
    for (const entry of await list(dir)) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory() || entry.isSymbolicLink()) { await rules(file, ctx, base); continue; }
      if (!/\.md$/i.test(entry.name)) continue;
      const data = await read(file);
      if (!data) continue;
      const match = FRONTMATTER.exec(data.text);
      const meta = match ? simpleYamlMap(match[1] ?? '') : {};
      const raw = meta.paths ?? meta.globs;
      const paths = raw == null ? null : globList(raw);
      if (raw != null && !paths) { issue(file, 'rulePaths'); continue; }
      await instruction(file, ctx, paths ? 'conditional' : 'candidate', 0, new Set(), { rule: true, ...(paths ? { paths, pathsBase: base ?? ctx.appliesTo } : {}) });
    }
  }

  function addSkill(data, file, ctx, dirName) {
    const match = FRONTMATTER.exec(data.text);
    const meta = match ? simpleYamlMap(match[1] ?? '') : {};
    const name = typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim() : dirName;
    const description = typeof meta.description === 'string' ? meta.description.trim() : '';
    const duplicate = entries.find(e => e.kind === 'skill' && e.name === name);
    add(data, file, ctx, { kind: 'skill', name, description, content: data.text, status: duplicate ? 'shadowed' : 'candidate' });
  }
  async function skills(dir, ctx) {
    searched.push({ path: dir, kind: 'skill', ...ctx });
    for (const entry of await list(dir)) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const file = path.join(dir, entry.name, 'SKILL.md');
      const data = await read(file);
      if (data) addSkill(data, file, ctx, entry.name);
    }
  }

  async function scanBase(base, scope, user = false) {
    const ctx = { source, scope, appliesTo: user ? null : base };
    const configDir = user ? (source === 'claude' ? claudeHome : codexHome) : path.join(base, source === 'claude' ? '.claude' : '.codex');
    searched.push({ path: user ? configDir : base, kind: 'instruction', ...ctx });
    if (source === 'claude') {
      await instruction(user ? userInstructions.claude : path.join(base, 'CLAUDE.md'), ctx);
      if (!user) {
        await instruction(path.join(configDir, 'CLAUDE.md'), ctx);
        await instruction(path.join(base, 'CLAUDE.local.md'), ctx);
      }
      await rules(path.join(configDir, 'rules'), ctx, user ? null : base);
    } else {
      const dir = user ? configDir : base;
      const overrideData = await read(path.join(dir, 'AGENTS.override.md'));
      await instruction(path.join(dir, 'AGENTS.override.md'), ctx);
      await instruction(user ? userInstructions.codex : path.join(dir, 'AGENTS.md'), ctx, overrideData?.text.trim() ? 'shadowed' : 'candidate');
    }
    await skills(path.join(configDir, 'skills'), ctx);
    // Codex は .agents/skills も読む（Pleiad の scanBase。ユーザーの段は ~/.agents/skills、作業場所は各階層の .agents/skills）
    if (source === 'codex') await skills(path.join(user ? home : base, '.agents', 'skills'), ctx);
  }

  await scanBase(home, 'user', true);
  for (const base of ancestors) await scanBase(base, 'directory');
  return { entries, diagnostics, searched, configs: [], skipped: [], limited };
}
