import { accessSync, constants, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { delimiter, isAbsolute, join } from 'node:path';
import type { AgentKind } from '@shared/agent';

/** CLI の子に渡さない環境変数（Albireo の接続先の鍵。開発中は環境変数で渡すことがある） */
const PROVIDER_KEYS = ['FIREWORKS_API_KEY', 'OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY'];

/**
 * CLI のエージェントの子に渡す env。その PC の設定とログインはそのまま使い（閉じ込めない）、Albireo の接続先の鍵は渡さない。
 * Mac の GUI 起動でも CLI の中身（/usr/bin/env node など）が見つかるように、探した場所を PATH に足す
 */
export function cliEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of PROVIDER_KEYS) delete env[name];
  env.PATH = cliPath(env.PATH, env);
  return env;
}

/** CLI の子に渡す PATH。Mac の GUI 起動でも CLI の中身（/usr/bin/env node など）が見つかるよう、探した場所を足す */
export function cliPath(path: string | undefined = process.env.PATH, env: NodeJS.ProcessEnv = process.env, platform = process.platform): string | undefined {
  if (platform !== 'darwin') return path;
  return [path, ...searchDirs(env, platform)].filter(Boolean).join(delimiter);
}

/** CLI を使うエージェントの実行ファイル名（Pleiad の core/backends/agents.mjs の cli.exe と同じ） */
export const CLI_EXE: Partial<Record<AgentKind, string>> = {
  'claude-code': 'claude', codex: 'codex', copilot: 'copilot', opencode: 'opencode',
  antigravity: 'agy', devin: 'devin', grok: 'grok',
};

// GUI から起動した Mac のアプリは PATH が /usr/bin:/bin:/usr/sbin:/sbin 程度しか無い。
// ログインシェルの PATH（nvm などもここで入る）を 1 度だけ読む。
const loginPaths = new Map<string, string>();
function loginShellPath(env: NodeJS.ProcessEnv): string | undefined {
  const shell = env.SHELL && isAbsolute(env.SHELL) ? env.SHELL : '/bin/zsh';
  if (loginPaths.has(shell)) return loginPaths.get(shell) || undefined;
  let path = '';
  try {
    const out = execFileSync(shell, ['-lic', 'printf "__ALBIREO__%s__END__" "$PATH"'], {
      timeout: 3000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...env, DISABLE_AUTO_UPDATE: 'true' },
    });
    path = /__ALBIREO__([\s\S]*?)__END__/.exec(out)?.[1] ?? '';
  } catch { /* シェルが無い・終わらないときは、よくある場所だけで探す */ }
  loginPaths.set(shell, path);
  return path || undefined;
}

/** 実行ファイルを探すディレクトリ。PATH の空欄・相対パス（作業ディレクトリ）は使わない。 */
export function searchDirs(env: NodeJS.ProcessEnv = process.env, platform = process.platform): string[] {
  const windows = platform === 'win32';
  const dirs = new Set((env.PATH ?? '').split(delimiter).map(p => p.trim().replace(/^"|"$/g, '')).filter(isAbsolute));
  const home = windows ? env.USERPROFILE : env.HOME;
  if (home && isAbsolute(home)) {
    dirs.add(join(home, '.local', 'bin'));
    // 公式のインストーラーが置く場所（Pleiad の core/backends/agents.mjs の searchDirs と同じ）
    for (const rel of ['.opencode/bin', '.grok/bin']) dirs.add(join(home, rel));
  }
  if (platform === 'darwin') {
    for (const dir of ['/opt/homebrew/bin', '/usr/local/bin']) dirs.add(dir);
    if (home && isAbsolute(home)) {
      for (const rel of ['.npm-global/bin', '.volta/bin', '.bun/bin', '.claude/local']) dirs.add(join(home, rel));
    }
    for (const dir of (loginShellPath(env) ?? '').split(':').map(p => p.trim()).filter(isAbsolute)) dirs.add(dir);
  }
  if (windows) {
    if (env.APPDATA && isAbsolute(env.APPDATA)) dirs.add(join(env.APPDATA, 'npm'));
    if (env.LOCALAPPDATA && isAbsolute(env.LOCALAPPDATA)) {
      for (const rel of ['agy/bin', 'devin/cli/bin']) dirs.add(join(env.LOCALAPPDATA, rel));
    }
  }
  if (env.npm_config_prefix && isAbsolute(env.npm_config_prefix)) dirs.add(env.npm_config_prefix);
  return [...dirs];
}

function filesFor(name: string, windows: boolean): string[] {
  if (!windows) return [name];
  if (name === 'claude') return [
    'claude.exe',
    'node_modules/@anthropic-ai/claude-code/bin/claude.exe',
    'node_modules/@anthropic-ai/claude-code/claude.exe',
    'node_modules/@anthropic-ai/claude-code/cli.js',
  ];
  // npm の包みは opencode-ai（PATH の opencode.cmd はその bin/opencode.exe を呼ぶだけ）
  if (name === 'opencode') return ['opencode.exe', 'node_modules/opencode-ai/bin/opencode.exe', 'node_modules/@opencode/cli/bin/opencode.exe'];
  // @github/copilot の包み（copilot.cmd → npm-loader.js）は、中身のネイティブの実行ファイルを直に使う（Pleiad の cli-installation.mjs と同じ見方）
  if (name === 'copilot') return ['copilot.exe', 'node_modules/@github/copilot-win32-x64/copilot.exe', 'node_modules/@github/copilot-win32-arm64/copilot.exe'];
  return [name + '.exe'];
}

/** PATH（Mac ではよくある場所とログインシェルの PATH も含む）から実行ファイルを探す。 */
export function findExecutable(name: string, env = process.env, platform = process.platform): string | undefined {
  const files = filesFor(name, platform === 'win32');
  for (const dir of searchDirs(env, platform)) {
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

export function findClaude(env = process.env, platform = process.platform): string | undefined {
  return findExecutable('claude', env, platform);
}

/** エージェントの CLI を探す（claude-code・codex・copilot・opencode・antigravity・devin・grok） */
export function findCli(kind: AgentKind, env = process.env, platform = process.platform): string | undefined {
  const exe = CLI_EXE[kind];
  return exe ? findExecutable(exe, env, platform) : undefined;
}
