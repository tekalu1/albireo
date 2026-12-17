import { expect, it } from 'vitest';
import { DEFAULT_AGENT, NEXUS_MODEL, connectionIssue, modelRefused, probeModel } from '@shared/agent';

const ref = 'FIREWORKS_API_KEY';
const body = (error: object) => JSON.stringify({ error });
const notIncluded = body({ code: 'FORBIDDEN', param: 'model', message: 'Model is not included.' });

it('本文がモデルを指す誤り（param: model）はモデルの拒否で、アカウントの停止にしない', () => {
  expect(modelRefused(403, notIncluded)).toBe(true);
  expect(modelRefused(404, JSON.stringify({ param: 'model' }))).toBe(true);
  expect(connectionIssue(ref, 403, notIncluded)).toBeUndefined();
  // 鍵の誤り・上限は、本文がモデルを指していてもモデルの拒否ではない
  expect(modelRefused(401, notIncluded)).toBe(false);
  expect(modelRefused(429, notIncluded)).toBe(false);
  expect(modelRefused(403, 'Forbidden')).toBe(false);
  expect(connectionIssue(ref, 403, 'Forbidden')).toBe('plan');
});

it('402 は本文がプランの終わりを書いていれば ended、それ以外は payment', () => {
  expect(connectionIssue(ref, 402, body({ code: 'PAYMENT_REQUIRED', message: 'Your Nexus plan has ended. Resubscribe at https://fireworks.ai' }))).toBe('ended');
  expect(connectionIssue(ref, 402, body({ message: 'Subscription expired' }))).toBe('ended');
  expect(connectionIssue(ref, 402, body({ message: 'Payment required' }))).toBe('payment');
  expect(connectionIssue(ref, 402)).toBe('payment');
  expect(connectionIssue(ref, 412)).toBe('billing');
});

it('既定のモデルは候補を順に試し、断られなかったところで止める。人が選んだモデルはそれだけを試す', async () => {
  const tried: string[] = [];
  const result = await probeModel(ref, '', async model => {
    tried.push(model);
    return model === NEXUS_MODEL ? { status: 200, body: '' } : { status: 403, body: notIncluded };
  });
  expect(tried).toEqual([DEFAULT_AGENT.model, NEXUS_MODEL]);
  expect(result).toMatchObject({ status: 200, model: NEXUS_MODEL });

  tried.length = 0;
  await probeModel(ref, DEFAULT_AGENT.model, async model => (tried.push(model), { status: 403, body: 'Forbidden' }));
  expect(tried).toEqual([DEFAULT_AGENT.model]);

  tried.length = 0;
  const own = await probeModel(ref, 'accounts/x/models/y', async model => (tried.push(model), { status: 403, body: notIncluded }));
  expect(tried).toEqual(['accounts/x/models/y']);
  expect(modelRefused(own.status, own.body)).toBe(true);
});
