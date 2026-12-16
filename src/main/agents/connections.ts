import { z } from 'zod';
import { DEFAULT_AGENT, type AgentProfile } from '@shared/agent';
import { getSecret } from '../store/secrets';
import { AgentError, modelId } from './turn';
import type { Availability } from './routing';

const endpoints = new Map([
  ['FIREWORKS_API_KEY', DEFAULT_AGENT.baseUrl!],
  ['OPENAI_API_KEY', 'https://api.openai.com/v1'],
  ['ANTHROPIC_API_KEY', 'https://api.anthropic.com'],
  ['OPENROUTER_API_KEY', 'https://openrouter.ai/api/v1'],
]);

function validUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) return false;
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  } catch { return false; }
}

const profileSchema = z.object({
  id: z.string().trim().min(1), kind: z.enum(['fireworks', 'openai-compatible', 'claude-code']),
  label: z.string(), model: z.string().trim(), enabled: z.boolean(),
  level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  baseUrl: z.string().trim().refine(validUrl).optional(),
  secretRef: z.string().regex(/^[A-Z][A-Z0-9_]*_API_KEY$/).optional(),
});

export function profiles(input: unknown): AgentProfile[] {
  const parsed = z.array(profileSchema).safeParse(input);
  if (!parsed.success || new Set(parsed.data.map(a => a.id)).size !== parsed.data.length) throw new AgentError('model');
  return parsed.data;
}

// 接続先を指定しなかったときだけ、キーの種類から補う。独自の URL に既定のキーを渡さない。
export function connect(agent: AgentProfile) {
  const parsed = profileSchema.safeParse(agent);
  if (!parsed.success) throw new AgentError('model');
  const profile = parsed.data;
  if (profile.kind === 'claude-code' && !profile.secretRef && !profile.baseUrl) return { profile, key: '' };
  profile.baseUrl = profile.baseUrl?.replace(/\/+$/, '') || endpoints.get(profile.secretRef ?? 'FIREWORKS_API_KEY');
  if (!profile.baseUrl) throw new AgentError('net');
  const ref = profile.secretRef ?? refForUrl(profile.baseUrl);
  if (!ref) throw new AgentError('noKey');
  const endpoint = endpoints.get(ref);
  if (endpoint && new URL(endpoint).origin !== new URL(profile.baseUrl).origin) throw new AgentError('key');
  const key = getSecret(ref);
  if (!key) throw new AgentError('noKey');
  profile.secretRef = ref;
  profile.model = modelId(profile.model) || (ref === 'OPENAI_API_KEY' ? 'gpt-5-mini' : '');
  if (!profile.model) throw new AgentError('model');
  return { profile, key };
}

type UsageWindow = { percent: number; until: number };
const usage = new Map<string, Map<string, UsageWindow>>();
const failed = new Map<string, { until: number; error: AgentError }>();

function refForUrl(baseUrl: string): string | undefined {
  const origin = new URL(baseUrl).origin;
  return [...endpoints].find(([, url]) => new URL(url).origin === origin)?.[0];
}

function account(profile: AgentProfile): string {
  if (profile.secretRef) return profile.secretRef;
  if (!profile.baseUrl) return profile.kind === 'claude-code' ? 'claude-code' : 'FIREWORKS_API_KEY';
  return (validUrl(profile.baseUrl) && refForUrl(profile.baseUrl)) || profile.id;
}

export function noteUsage(profile: AgentProfile, window: string, percent: number, until = Date.now() + 60_000) {
  const ref = account(profile);
  const windows = usage.get(ref) ?? new Map<string, UsageWindow>();
  windows.set(window, { percent, until });
  usage.set(ref, windows);
}

export function availability(profile: AgentProfile, now = Date.now()): Availability {
  const windows = usage.get(account(profile));
  let percent = 0;
  windows?.forEach(({ until, percent: value }) => {
    if (until > now) percent = Math.max(percent, value);
  });
  return { usage: percent, failed: (failed.get(profile.id)?.until ?? 0) > now };
}

export function recentFailure(profile: AgentProfile): AgentError | undefined {
  return availability(profile).failed ? failed.get(profile.id)?.error : undefined;
}

export function noteFailure(profile: AgentProfile, error: AgentError) {
  if (error.reason === 'limit') noteUsage(profile, 'limit', 100);
  if (['net', 'model', 'key'].includes(error.reason)) {
    failed.set(profile.id, { until: Date.now() + 30_000, error });
  }
}

export function retry(profile: AgentProfile) {
  failed.delete(profile.id);
}

export function readUsage(profile: AgentProfile, headers: Headers) {
  for (const unit of ['requests', 'tokens']) {
    const limit = Number(headers.get('x-ratelimit-limit-' + unit));
    const remaining = headers.get('x-ratelimit-remaining-' + unit);
    if (limit > 0 && remaining !== null && Number.isFinite(Number(remaining))) {
      noteUsage(profile, unit, 100 * (limit - Number(remaining)) / limit);
    }
  }
  if (headers.get('x-ratelimit-over-limit') === 'yes') noteUsage(profile, 'limit', 100);
}
