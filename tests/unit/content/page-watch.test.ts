// 出したファイルの変化（Pleiad の core/page-watch.mjs の写しを src/main/content/pleiad-host.ts につないだ所）。
// AI が同じパスのファイルを書き直すと、ページの API（api/content・api/raw）が新しい中身と新しい版を返すことを、本物の fs.watch で見る。
// 窓（Electron の BrowserWindow）は作らないので、タブへの知らせ（pleiad:page-command の changed）は実物の確かめで見る。
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let serve: ((req: Request) => Promise<Response>) | null = null;
vi.mock('electron', () => ({
  app: { on: vi.fn(), getPath: () => tmpdir() },
  BrowserWindow: {}, WebContentsView: {}, ipcMain: { on: vi.fn() }, nativeTheme: {}, net: {}, screen: {}, session: {}, shell: {},
  protocol: { handle: (_scheme: string, fn: (req: Request) => Promise<Response>) => { serve = fn; } },
}));
vi.mock('../../../src/main/agents', () => ({ sendTurn: vi.fn() }));
vi.mock('../../../src/main/ipc/handle', () => ({ handle: vi.fn(), sendTo: vi.fn() }));
vi.mock('../../../src/main/store/settings', () => ({ loadSettings: () => ({ lang: 'ja', theme: 'system' }) }));
vi.mock('../../../src/main/windows/main-window', () => ({ getMainWindow: () => null }));

const host = await import('../../../src/main/content/pleiad-host');
const { readFile } = await import('node:fs/promises');

let dir = '';
const get = async (route: string, id: string) => serve!(new Request(`http://albireo.localhost/_pleiad/s/albireo/api/${route}?path=${id}&watchOwner=${id}`));
const content = async (id: string) => (await get('content', id)).json() as Promise<{ text?: string; version: number }>;
async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  const end = Date.now() + 5000;
  for (;;) {
    const v = await read();
    if (ok(v) || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'albireo-page-watch-'));
  host.registerPleiadHost();
  host.onReread(async (s) => ({ text: await readFile(s.file!, 'utf8') }));
});
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

describe('出したファイルの変化', () => {
  it('タブのページの URL に、見張りの持ち主（watchOwner）が付く', () => {
    expect(new URL(host.tabUrl('c7')).searchParams.get('watchOwner')).toBe('c7');
  });

  it('同じパスに書き直すと、api/content と api/raw が新しい中身と新しい版を返す', async () => {
    const file = join(dir, 'note.txt');
    await writeFile(file, 'one');
    host.addShown({ id: 'w1', kind: 'file', title: '', name: 'note.txt', coarse: 'text', what: 'code', openedAt: Date.now(), text: 'one', file });
    const first = await content('w1');
    expect(first).toMatchObject({ text: 'one', version: 0 });
    await writeFile(file, 'two');
    const next = await until(() => content('w1'), (v) => v.text === 'two');
    expect(next.text).toBe('two');
    expect(next.version).toBeGreaterThan(first.version);
    expect(await (await get('raw', 'w1')).text()).toBe('two');
  });

  it('タブを閉じて控えを消すと、その分の見張りは外れる', async () => {
    const file = join(dir, 'gone.txt');
    await writeFile(file, 'a');
    host.addShown({ id: 'w2', kind: 'file', title: '', name: 'gone.txt', coarse: 'text', what: 'code', openedAt: Date.now(), text: 'a', file });
    await content('w2');
    const reread = vi.fn(async () => ({}));
    host.onReread(reread);
    host.forgetShown('w2');
    // 同じファイルの控えをもう 1 つ置く（ページがまだ読んでいないので、こちらは見張りに登録していない）。
    // w2 の見張りが残っていれば、書き直しでこれが読み直される
    host.addShown({ id: 'w3', kind: 'file', title: '', name: 'gone.txt', coarse: 'text', what: 'code', openedAt: Date.now(), text: 'a', file });
    await writeFile(file, 'b');
    await new Promise((r) => setTimeout(r, 600));
    expect(reread).not.toHaveBeenCalled();
  });
});
