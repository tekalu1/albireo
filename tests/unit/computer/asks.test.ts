// 人にログイン情報を頼む道具（asks.ts の request_login。承認済み 2026-12-17 の 03-login）。
// 保存かやめたかが分かるまで返さず、AI にはサイトの名前だけを返す（値は返さない）。
import { expect, test, vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */
const h = vi.hoisted(() => ({ saved: [] as any[], states: [] as any[], asks: [] as any[] }));
vi.mock('../../../src/main/app-ipc', () => ({ setAppState: (s: any) => h.states.push(s) }));
vi.mock('../../../src/main/ipc/handle', () => ({ broadcast: (c: string, p: any) => { if (c === 'computer:ask') h.asks.push(p); } }));
vi.mock('../../../src/main/store/secrets', () => ({
  LOGIN_PREFIX: 'login:',
  listSecrets: () => [{ name: 'login:rooms.example.com', updatedAt: 1, user: 'taro' }],
  setSecret: (...a: any[]) => h.saved.push(a),
}));
vi.mock('electron', () => ({ app: { getPath: () => '', getAppPath: () => '' } }));

const { createAsks } = await import('../../../src/main/computer/asks');

function setup() {
  h.saved.length = 0; h.states.length = 0; h.asks.length = 0;
  const asks = createAsks({ browser: () => undefined, locale: () => 'ja', session: 's', live: () => true });
  const tool = asks.tools.find(t => t.name === 'request_login')!;
  return { asks, tool };
}

test('保存したら値を返さずにサイトの名前だけを返し、札は「考えています」に戻す', async () => {
  const { asks, tool } = setup();
  const ac = new AbortController();
  const result = tool.run({ site: 'https://rooms.example.com/login' }, ac.signal);
  expect(h.asks.at(-1)).toEqual({ kind: 'login', site: 'rooms.example.com' });
  expect(h.states.at(-1)).toEqual({ state: 'operating', where: 'loginWait' });
  expect(await asks.answer({ kind: 'login', user: 'taro', password: 'dummy-pass-1' })).toEqual({ ok: true });
  const text = await result;
  expect(text).toContain('rooms.example.com');
  expect(text).not.toContain('dummy-pass-1');
  expect(h.saved).toEqual([['login:rooms.example.com', 'dummy-pass-1', 'taro']]);
  expect(h.asks.at(-1)).toBeNull();
  expect(h.states.at(-1)).toEqual({ state: 'thinking', where: null });
});

test('ログインできなかったときは、預けたユーザー名を入れて頼み直す。やめたら「やめました」を返す', async () => {
  const { asks, tool } = setup();
  const result = tool.run({ site: 'rooms.example.com', failed: true }, new AbortController().signal);
  expect(h.asks.at(-1)).toEqual({ kind: 'login', site: 'rooms.example.com', user: 'taro', failed: true });
  expect(await asks.answer({ kind: 'login', user: 'taro', password: '' })).toEqual({ ok: false });
  await asks.answer({ kind: 'login', cancel: true });
  const cancelled = await result;
  expect(cancelled).toMatchObject({ isError: true });
  expect(typeof cancelled !== 'string' && cancelled.parts[0]?.type === 'text' && cancelled.parts[0].text).toContain('やめ');
  expect(h.saved).toEqual([]);
});

test('■ で止めたら待つのをやめて欄を閉じる', async () => {
  const { asks, tool } = setup();
  const ac = new AbortController();
  const result = tool.run({ site: 'rooms.example.com' }, ac.signal);
  asks.stop();
  const aborted = await result;
  expect(aborted).toMatchObject({ isError: true });
  expect(typeof aborted !== 'string' && aborted.parts[0]?.type === 'text' && aborted.parts[0].text).toContain('止め');
  expect(h.asks.at(-1)).toBeNull();
  ac.abort();
});
