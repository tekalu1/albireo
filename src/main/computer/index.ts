import { app, globalShortcut } from 'electron';
import { join } from 'node:path';
import { z } from 'zod';
import type { ToolContext } from '@shared/tools';
import { subscribeStream } from '../agents';
import { handle } from '../ipc/handle';
import { registerTool } from '../tools/registry';
import { Browser } from './browser';
import { browserExecutable } from './downloads';
import { Apps, list, Operations } from './operations';
import { mac } from './platform/darwin';
import { windowsDesktop } from './platform/win32';

export function registerComputer(): void {
  const ops = new Operations();
  const desktop = process.platform === 'win32' ? windowsDesktop : mac;
  const apps = new Apps(desktop);
  let session: Browser | undefined;
  const browser = () => {
    if (!session) {
      const exe = browserExecutable();
      if (!exe) throw new Error('computer.download');
      session = new Browser(exe, join(app.getPath('userData'), 'computer'));
    }
    return session;
  };
  const stop = () => ops.stop();
  handle('computer:stop', stop);
  const shortcut = 'Control+Alt+Escape';
  const registered = globalShortcut.register(shortcut, stop);
  if (!registered) console.warn('computer.shortcutUnavailable');
  subscribeStream(e => {
    if (e.type === 'start') ops.start(e.turnId);
    if (e.type === 'end' || e.type === 'error') ops.end(e.turnId);
  });
  app.once('before-quit', () => {
    stop();
    if (registered) globalShortcut.unregister(shortcut);
    desktop.close();
    void session?.close();
  });

  function tool<S extends z.ZodObject>(name: string, description: string, schema: S,
    action: (input: z.infer<S>, signal: AbortSignal, ctx: ToolContext) => Promise<string>) {
    const { $schema, ...inputSchema } = z.toJSONSchema(schema);
    registerTool({
      name, description, inputSchema,
      run(input, ctx) {
        return ops.run(ctx, signal => {
          ctx.setWhere(name.startsWith('browser_') ? 'browser' : 'app');
          return action(schema.parse(input), signal, ctx);
        });
      },
    });
  }
  const number = z.number().int().positive();
  const text = z.string().max(100000);
  const window = number.describe('computer_windows の窓番号');
  const n = number.describe('直前の一覧の要素番号');
  const show = ({url, items}: Awaited<ReturnType<Browser['snapshot']>>) =>
    JSON.stringify({ url, elements: list(items) });
  const mark = () => {};

  tool('browser_open', '専用ブラウザーの裏の窓で URL を開き、操作できる要素を番号で返す。',
    z.object({ url: z.string() }), async (q,s) => show(await browser().open(q.url,s)));
  tool('browser_snapshot', '専用ブラウザーの現在の要素一覧を更新する。', z.object({}),
    async (_,s) => show(await browser().snapshot(s)));
  tool('browser_click', '専用ブラウザーのリンクやボタンを番号で押し、新しい一覧を返す。',
    z.object({ n }), async (q,s) => show(await browser().act(q.n,s,mark)));
  tool('browser_fill', '専用ブラウザーの入力欄を番号で指定して内容を置き換える。',
    z.object({ n, text }), async (q,s) => show(await browser().act(q.n,s,mark,q.text)));
  tool('browser_press', '専用ブラウザー内で送信・移動する。', z.object({ key:
    z.enum(['Enter','Tab','Escape','ArrowDown','ArrowUp','PageUp','PageDown']) }),
    async (q,s) => show(await browser().press(q.key,s)));

  tool('computer_windows', 'デスクトップアプリの窓の一覧。Web 操作は browser_open を使う。',
    z.object({}), async () => JSON.stringify(apps.windows()));
  tool('computer_elements', '窓を前面に出さず直接操作できる要素の一覧を返す。',
    z.object({ window }), async (q,s) => JSON.stringify(list(await apps.elements(q.window,s))));
  tool('computer_click', 'アプリのボタンなどを番号で直接押す。', z.object({ window, n }),
    (q,s) => apps.act(q.window,q.n,s,mark));
  tool('computer_type', 'アプリの入力欄を番号で選んで内容を置き換える。', z.object({ window, n, text }),
    (q,s) => apps.act(q.window,q.n,s,mark,q.text));
}
