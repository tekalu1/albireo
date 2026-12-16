import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import type { AgentProfile } from '@shared/agent';

export function usesClaude(agent: AgentProfile): boolean {
  return agent.kind === 'fireworks' || agent.kind === 'claude-code';
}

// PATH の空欄・相対パス（作業ディレクトリ）や npm のシェル経由の起動は使わない。
export function findClaude(env = process.env, platform = process.platform): string | undefined {
  const windows = platform === 'win32';
  const dirs = new Set((env.PATH ?? '').split(delimiter).map(p => p.trim().replace(/^"|"$/g, '')).filter(isAbsolute));
  const home = windows ? env.USERPROFILE : env.HOME;
  if (home && isAbsolute(home)) dirs.add(join(home, '.local', 'bin'));
  if (windows && env.APPDATA && isAbsolute(env.APPDATA)) dirs.add(join(env.APPDATA, 'npm'));
  if (env.npm_config_prefix && isAbsolute(env.npm_config_prefix)) dirs.add(env.npm_config_prefix);
  const files = windows ? [
    'claude.exe',
    'node_modules/@anthropic-ai/claude-code/bin/claude.exe',
    'node_modules/@anthropic-ai/claude-code/claude.exe',
    'node_modules/@anthropic-ai/claude-code/cli.js',
  ] : ['claude'];
  for (const dir of dirs) {
    for (const file of files) {
      const path = join(dir, file);
      try {
        if (!statSync(path, { throwIfNoEntry: false })?.isFile()) continue;
        accessSync(path, constants.X_OK);
        return path;
      } catch { /* 読めない場所は飛ばす */ }
    }
  }
}
