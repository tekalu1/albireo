// CLI のエージェントの接続先（API の形ごとの env と専用の設定の置き場）。
// 人の CLI の設定（~/.claude・~/.codex など）は触らず、接続先ごとの置き場を userData の下に作る。
// 鍵はファイルに書かず、子プロセスの環境変数で渡す（設定ファイルには環境変数の名前だけを書く）。
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';
import { API_PROVIDERS, endpointModel, shapeOf, type AgentProfile } from '@shared/agent';

export function endpointProfile(profile: Pick<AgentProfile, 'kind' | 'secretRef' | 'baseUrl'>): boolean {
  return !!(profile.secretRef || profile.baseUrl) && !!shapeOf(profile);
}

export function supportsServerSearch(profile: AgentProfile, provider: 'ANTHROPIC_API_KEY' | 'OPENAI_API_KEY'): boolean {
  if (!endpointProfile(profile)) return true;
  return URL.parse(profile.baseUrl ?? '')?.origin === new URL(API_PROVIDERS[provider].baseUrl).origin;
}

const cleanBase = (baseUrl: string) => baseUrl.replace(/\/+$/, '');
/** Anthropic 互換のクライアントは base URL に /v1 を自分で足す */
const anthropicBase = (baseUrl: string) => cleanBase(baseUrl).replace(/\/v1$/, '');

/** 接続先ごとの専用の置き場（userData/cli-endpoints/<cli>-<接続先の hash>） */
export function endpointHome(profile: AgentProfile): string {
  const id = createHash('sha256')
    .update([profile.kind, profile.secretRef ?? '', cleanBase(profile.baseUrl ?? '')].join('\n'))
    .digest('hex').slice(0, 16);
  const dir = join(app.getPath('userData'), 'cli-endpoints', `${profile.kind}-${id}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function writeToml(file: string, text: string): void {
  writeFileSync(file, text.replaceAll('\n', '\r\n'));
}

function openCodeConfig(profile: AgentProfile, model: string): string {
  return JSON.stringify({
    provider: {
      albireo: {
        npm: '@ai-sdk/openai-compatible',
        name: profile.name || 'Custom',
        options: { baseURL: cleanBase(profile.baseUrl!), apiKey: '{env:ALBIREO_API_KEY}' },
        models: {
          [model]: {
            name: model, attachment: true, tool_call: true,
            modalities: { input: ['text', 'image'], output: ['text'] },
          },
        },
      },
    },
    enabled_providers: ['albireo'],
  });
}

/** CLI の子に足す環境変数。専用の置き場と鍵を用意し、人のログインと設定は読ませない */
export function endpointEnv(profile: AgentProfile, key: string): NodeJS.ProcessEnv {
  const home = endpointHome(profile);
  const model = endpointModel(profile);
  const baseUrl = cleanBase(profile.baseUrl!);
  switch (profile.kind) {
    case 'claude-code': {
      const native = profile.secretRef === 'ANTHROPIC_API_KEY';
      return {
        CLAUDE_CONFIG_DIR: home,
        ANTHROPIC_BASE_URL: anthropicBase(baseUrl),
        ANTHROPIC_AUTH_TOKEN: native ? '' : key,
        ANTHROPIC_API_KEY: native ? key : '',
        CLAUDE_CODE_OAUTH_TOKEN: '',
        ANTHROPIC_MODEL: model,
        ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
        ANTHROPIC_DEFAULT_SONNET_MODEL: model,
        ANTHROPIC_DEFAULT_OPUS_MODEL: model,
        CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1',
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        CLAUDE_CODE_ATTRIBUTION_HEADER: '0',
        MAX_RETRIES: '0',
      };
    }
    case 'codex':
      return { CODEX_HOME: home, ALBIREO_API_KEY: key };
    case 'opencode': {
      for (const name of ['cfg', 'data', 'state', 'cache']) mkdirSync(join(home, name), { recursive: true });
      return {
        XDG_CONFIG_HOME: join(home, 'cfg'), XDG_DATA_HOME: join(home, 'data'),
        XDG_STATE_HOME: join(home, 'state'), XDG_CACHE_HOME: join(home, 'cache'),
        OPENCODE_CONFIG_CONTENT: openCodeConfig(profile, model),
        OPENCODE_DISABLE_AUTOUPDATE: 'true',
        ALBIREO_API_KEY: key,
      };
    }
    case 'grok': {
      writeToml(join(home, 'config.toml'), [
        '[endpoints]', `models_base_url=${JSON.stringify(baseUrl)}`,
        '[models]', `default=${JSON.stringify(model)}`,
        `[model.${JSON.stringify(model)}]`, `model=${JSON.stringify(model)}`, `base_url=${JSON.stringify(baseUrl)}`, 'env_key="ALBIREO_API_KEY"', '',
      ].join('\n'));
      return { GROK_HOME: home, XAI_API_KEY: key, ALBIREO_API_KEY: key };
    }
    case 'copilot': {
      // Copilot の providers.json。鍵の値は書かず、子の環境変数を読むコマンドにする
      const shape = shapeOf(profile);
      const apiKeyCommand = process.platform === 'win32' ? 'powershell.exe -NoProfile -Command [Console]::Write($env:ALBIREO_API_KEY)' : 'printenv ALBIREO_API_KEY';
      writeFileSync(join(home, 'providers.json'), JSON.stringify({
        providers: [{
          id: 'albireo', name: profile.name || 'Custom', baseUrl,
          type: shape === 'messages' ? 'anthropic' : 'openai',
          ...(shape === 'messages' ? {} : { wireApi: shape === 'responses' ? 'responses' : 'completions' }),
          apiKeyCommand,
          models: [{ id: model, name: model }],
        }],
      }, null, 2));
      return { COPILOT_HOME: home, ALBIREO_API_KEY: key, COPILOT_MODEL: model };
    }
    default:
      return {};
  }
}
