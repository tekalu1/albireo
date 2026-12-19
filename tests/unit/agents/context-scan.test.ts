import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanContext } from '../../../src/pleiad/core/context-scan.mjs';
import { nativeInstructionEntries } from '../../../src/pleiad/core/context-session.mjs';

const dirs: string[] = [];
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'albireo-context-'));
  dirs.push(dir);
  return dir;
}
const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const skill = (path: string, name: string) => write(join(path, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} description\n---\nbody of ${name}\n`);


const scanPlanFor = (source: 'claude' | 'codex') => {
  const scope = { sources: [source], excludePaths: [] };
  const kinds = { instruction: scope, skill: scope, mcp: null };
  return { user: { roots: [], kinds }, directory: { roots: [], kinds }, mcp: { disabled: [], prefer: {} }, skill: { prefer: {} } };
};
const scanAt = (cwd: string, source: 'claude' | 'codex') => ({ cwd, plan: scanPlanFor(source) });

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('context scan', () => {
  it('reads Claude Code instructions and skills from the user, git root, and workspace', async () => {
    const dir = fixture();
    const home = join(dir, 'home');
    const root = join(dir, 'repo');
    const sub = join(root, 'packages', 'app');
    mkdirSync(join(root, '.git'), { recursive: true });
    mkdirSync(sub, { recursive: true });
    write(join(home, '.claude', 'CLAUDE.md'), 'user claude');
    write(join(root, 'CLAUDE.md'), 'root claude');
    write(join(root, '.claude', 'CLAUDE.md'), 'dot claude');
    write(join(root, 'CLAUDE.local.md'), 'local claude');
    write(join(sub, 'CLAUDE.md'), 'sub claude');
    write(join(root, '.claude', 'rules', 'db.md'), '---\npaths:\n  - src/**/*.ts\n---\nrule body');
    skill(join(home, '.claude', 'skills', 'user-skill'), 'user-skill');
    skill(join(root, '.claude', 'skills', 'repo-skill'), 'repo-skill');

    const scan = await scanContext(scanAt(sub, 'claude'), { home, claudeHome: join(home, '.claude'), codexHome: join(home, '.codex') });
    const texts = scan.entries.filter(e => e.kind === 'instruction').map(e => e.content);
    expect(texts).toEqual(expect.arrayContaining(['user claude', 'root claude', 'dot claude', 'local claude', 'sub claude']));
    expect(scan.entries.some(e => e.kind === 'instruction' && e.status === 'conditional' && e.content?.includes('rule body'))).toBe(true);
    expect(scan.entries.filter(e => e.kind === 'skill').map(e => e.name)).toEqual(expect.arrayContaining(['user-skill', 'repo-skill']));

    const native = await nativeInstructionEntries(sub, 'claude', { home, claudeHome: join(home, '.claude'), codexHome: join(home, '.codex') });
    expect(native.entries?.some(e => (e as { status?: string }).status === 'conditional')).toBe(false);
  });

  it('reads Codex instructions, override, and .agents skills', async () => {
    const dir = fixture();
    const home = join(dir, 'home');
    const root = join(dir, 'repo');
    const sub = join(root, 'service');
    mkdirSync(join(root, '.git'), { recursive: true });
    mkdirSync(sub, { recursive: true });
    write(join(home, '.codex', 'AGENTS.md'), 'user codex');
    write(join(root, 'AGENTS.md'), 'root codex');
    write(join(root, 'AGENTS.override.md'), 'override codex');
    write(join(sub, 'AGENTS.md'), 'sub codex');
    skill(join(home, '.agents', 'skills', 'shared-user'), 'shared-user');
    skill(join(root, '.agents', 'skills', 'shared-repo'), 'shared-repo');
    skill(join(root, '.codex', 'skills', 'codex-repo'), 'codex-repo');

    const scan = await scanContext(scanAt(sub, 'codex'), { home, claudeHome: join(home, '.claude'), codexHome: join(home, '.codex') });
    const byText = new Map(scan.entries.filter(e => e.kind === 'instruction').map(e => [e.content, e.status]));
    expect(byText.get('user codex')).toBe('candidate');
    expect(byText.get('root codex')).toBe('shadowed');
    expect(byText.get('override codex')).toBe('candidate');
    expect(byText.get('sub codex')).toBe('candidate');
    expect(scan.entries.filter(e => e.kind === 'skill').map(e => e.name)).toEqual(expect.arrayContaining(['shared-user', 'shared-repo', 'codex-repo']));
  });

  it('rescans after moving to a deeper workspace and picks up that directory', async () => {
    const dir = fixture();
    const home = join(dir, 'home');
    const root = join(dir, 'repo');
    const sub = join(root, 'sub');
    mkdirSync(join(root, '.git'), { recursive: true });
    mkdirSync(sub, { recursive: true });
    write(join(root, 'CLAUDE.md'), 'root claude');
    write(join(sub, 'CLAUDE.md'), 'moved claude');
    const options = { home, claudeHome: join(home, '.claude'), codexHome: join(home, '.codex') };

    const before = await scanContext(scanAt(root, 'claude'), options);
    expect(before.entries.some(e => e.content === 'moved claude')).toBe(false);
    const after = await scanContext(scanAt(sub, 'claude'), options);
    expect(after.entries.some(e => e.content === 'moved claude')).toBe(true);
  });
});
