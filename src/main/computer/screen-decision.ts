import { decide, decisionAvailable } from '../fast/decision';
import { decisionBody, parseDecision } from '../../pleiad/core/computer-use/decider.mjs';
import { SCREEN_DECISION_TIMEOUT_MS } from '@shared/execution-limits';

export const screenDecider = {
  route: async () => decisionAvailable() ? { via: 'key', endpoint: { kind: 'decision' } } : { via: null },
  async ask({ jpeg, until, signal }: { jpeg: Uint8Array; until: string; signal?: AbortSignal }) {
    const body = decisionBody(Buffer.from(jpeg).toString('base64'), until);
    const result = await decide(body, { signal, timeoutMs: SCREEN_DECISION_TIMEOUT_MS });
    if (!result.ok) return { ok: false, code: result.status ? 'http_' + result.status : result.reason };
    const p = parseDecision(result.json);
    return p === null ? { ok: false, code: 'bad_response' } : { ok: true, p };
  },
};
