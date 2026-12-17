import { app, globalShortcut } from 'electron';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { helperEnvironment } from './env';
import { z } from 'zod';
import type { ToolContext, ToolResult } from '@shared/tools';
import { askComputer, subscribeStream } from '../agents';
import { getAppState, setAppState } from '../app-ipc';
import { registerStopHandler, stopAll } from '../stop-all';
import { broadcast, handle } from '../ipc/handle';
import { getSecret } from '../store/secrets';
import { loadSettings } from '../store/settings';
import { borrow } from './borrow';
import { waitUntil } from './wait';
import { choose, pixels } from './grounding';
import { drag } from './drag';
import { capture, mouseFor } from './platform/mouse';
import { registerTool } from '../tools/registry';
import { Browser } from './browser';
import { browserExecutable } from './helper';
import { Overlay } from './overlay';
import { Apps, list, Operations } from './operations';
import { mac } from './platform/darwin';
import { launchMac } from './platform/darwin/launch';
import { listStartApps } from './platform/win32/apps';
import { calculate, launch } from './platform/win32/launch';
import { win32, windowsDesktop } from './platform/win32';

/** 常時の停止キー。Mac の Control+Alt+Escape は Option+Esc 系の強制終了と紛らわしいので別のキーにする。 */
export const stopShortcut = (platform = process.platform) => platform === 'darwin' ? 'Control+Alt+Backspace' : 'Control+Alt+Escape';

export function registerComputer(): void {
  const ops = new Operations();
  const desktop = process.platform === 'win32' ? windowsDesktop : mac;
  const apps = new Apps(desktop);
  // 起動のときに待たされないよう、ストアアプリなどの一覧を裏で用意しておく。
  if (process.platform === 'win32') void listStartApps();
  let session: Browser | undefined;
  const browser = () => {
    if (!session) {
      const exe = browserExecutable();
      if (!exe) throw new Error('computer.download');
      session = new Browser(exe, join(app.getPath('userData'), 'computer'));
    }
    return session;
  };
  const overlay = new Overlay();
  const stop = () => { ops.stop(); overlay.clear(); };
  registerStopHandler('computer', stop);
  // 星・キャラと停止キーはここで同じ停止処理に合流する。
  handle('computer:stop', stopAll);
  const shortcut = stopShortcut();
  let retry: NodeJS.Timeout | undefined;
  let fallback: NodeJS.Timeout | undefined;
  function registerStop() {
    if (globalShortcut.register(shortcut, stopAll)) {
      clearInterval(fallback);
      return;
    }
    if (!retry) console.warn('computer.shortcutUnavailable');
    if (process.platform === 'win32' && !fallback) {
      let pressed = false;
      fallback = setInterval(() => {
        const down = win32().stopPressed();
        if (down && !pressed) stopAll();
        pressed = down;
      }, 20);
    }
    retry = setTimeout(registerStop, 5000);
  }
  registerStop();
  subscribeStream(e => {
    if (e.type === 'start') {
      ops.start(e.turnId);
      apps.reset();
      session?.reset();
    }
    if (e.type === 'end' || e.type === 'error') ops.end(e.turnId);
  });
  app.once('before-quit', event => {
    stop();
    clearTimeout(retry);
    clearInterval(fallback);
    if (globalShortcut.isRegistered(shortcut)) globalShortcut.unregister(shortcut);
    overlay.hideBrowser();
    desktop.close();
    if (session) {
      event.preventDefault();
      void session.close().finally(() => app.quit());
    }
  });

  function tool<S extends z.ZodObject>(name: string, description: string, schema: S,
    action: (input: z.infer<S>, signal: AbortSignal, ctx: ToolContext) => Promise<ToolResult>) {
    const { $schema, ...inputSchema } = z.toJSONSchema(schema);
    registerTool({
      name, description, inputSchema,
      run(input, ctx): Promise<ToolResult> {
        if (getAppState().off) return Promise.resolve('computer.stopped');
        return ops.run(ctx, signal => {
          setAppState({state:'operating',where:name.startsWith('browser_') ? 'browser' : 'app'});
          return action(schema.parse(input), signal, ctx);
        }) as Promise<ToolResult>;
      },
    });
  }
  const number = z.number().int().positive();
  const text = z.string().max(100000);
  const window = number.describe('computer_windows の窓番号');
  const n = number.describe('直前の一覧の要素番号');
  const goal = { n:n.optional(), target:z.string().min(1).max(500).optional().describe('番号がない時だけ。押す対象の説明') };
  const ask = (s:AbortSignal) => (prompt:string,png?:Buffer) => askComputer(s,prompt,png);
  const show = ({url, items, headings}: Awaited<ReturnType<Browser['snapshot']>>) =>
    JSON.stringify({ url, headings, elements: list(items) });
  tool('browser_show', '人が見たいときに専用ブラウザーの映像の窓（プレビュー）を表示する。visible=false で閉じて隠す。',
    z.object({visible:z.boolean()}), async (q,s) => {
      if (q.visible) await overlay.showBrowser(await browser().stream(s));
      else overlay.hideBrowser();
      return 'ok';
    });
  tool('browser_close_window', '専用ブラウザーの映像の窓（プレビュー）を閉じて消す。タブとページはそのまま残る。',
    z.object({}), async () => {
      overlay.hideBrowser();
      return 'ok: closed the browser preview window';
    });
  tool('browser_close_tab', '専用ブラウザーの今のタブ（ページ）を閉じる。最後のタブなら専用ブラウザーを終了し、映像の窓も閉じる。',
    z.object({}), async (_,s) => {
      const page = await browser().closeTab(s);
      if (!page) {
        overlay.hideBrowser();
        return JSON.stringify({ closed: true, tabs: 0 });
      }
      return show(page);
    });

  tool('browser_open', '専用ブラウザーで URL を開く。新しいタブの指定時は newTab=true。見出しと番号付きの操作できる要素を返す。',
    z.object({ url: z.string(), newTab:z.boolean().optional() }), async (q,s) => show(await browser().open(q.url,s,q.newTab)));
  tool('browser_snapshot', '専用ブラウザーの現在の要素一覧を更新する。', z.object({}),
    async (_,s) => show(await browser().snapshot(s)));
  tool('browser_click', '専用ブラウザーのリンクやボタンを n で押す。番号が無ければ target で指定する。',
    z.object(goal), async (q,s) => {
      const b = browser();
      if (q.n !== undefined) return show(await b.act(q.n,s,overlay.browserMark));
      const choice = await choose(q,(await b.snapshot(s)).items,ask(s),() => b.capture(s));
      if (choice.n !== undefined) return show(await b.act(choice.n,s,overlay.browserMark));
      overlay.point(choice.point,true);
      return show(await b.clickPoint(choice.point,s));
    });
  tool('browser_fill', '専用ブラウザーの入力欄を番号で指定して内容を置き換える。',
    z.object({ n, text }), async (q,s) => show(await browser().act(q.n,s,overlay.browserMark,q.text)));
  tool('browser_press', '専用ブラウザー内で送信・移動する。', z.object({ key:
    z.enum(['Enter','Tab','Escape','ArrowDown','ArrowUp','PageUp','PageDown']) }),
    async (q,s) => show(await browser().press(q.key,s)));

  if (process.platform === 'win32') {
    tool('computer_open', 'Windows のアプリ・ファイル・フォルダー・URL・コマンドを OS の手段で開き、窓を確認する。app にはアプリ名（日本語・英語）、ファイルやフォルダーのパス、URL（ms-settings: なども）、コマンド（例: notepad.exe C:\\a.txt）のどれでも書ける。実行ファイル名が分かるアプリは mspaint・explorer・calc・notepad のように実行ファイル名で渡すと速い（日本語名でも開ける）。パスはファイルの関連付け、コマンドは Start-Process、名前はスタートメニューのショートカット・ストアアプリ・Start-Process・Windows の検索の順で開く。固定のアプリ一覧には頼らない。既に開いていても新規に開く。',
      z.object({ app:z.string().min(1).max(1000).describe('アプリ名・パス・URL・コマンドのどれでも') }), async ({app},s) => {
        try {
          const win = await launch(app,s);
          return JSON.stringify({ opened:app, window:apps.remember(win) });
        } catch (error) {
          if (error instanceof Error && error.message === 'computer.openUnverified') {
            return JSON.stringify({ opened:app, window:null, unverified:true,
              hint:'起動は依頼しましたが、窓をまだ確認できていません。computer_windows で窓の一覧を見直すか、computer_wait_until で待って確認してください。手動で開くよう利用者に頼まないでください。' });
          }
          throw error;
        }
      });
    tool('computer_shell', 'PowerShell でコマンドを実行し、終了コード・標準出力・標準エラーを返す。アプリの起動、ファイルの読み書き・検索、情報の取得など何でもシェルで行える（承認は不要）。',
      z.object({ command:z.string().min(1).max(10000).describe('PowerShell のコマンド'),
        cwd:z.string().optional().describe('作業フォルダー。省略時は利用者のホーム') }), async (q,s) => {
        const script = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Text.Encoding]::UTF8; ' + q.command;
        const encoded = Buffer.from(script, 'utf16le').toString('base64');
        const exe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        return await new Promise<string>((resolve, reject) => {
          const child = spawn(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
            cwd: q.cwd || homedir(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
            env: { ...helperEnvironment(), PATHEXT: process.env.PATHEXT },
          });
          let out = '', err = '';
          const cap = 20000;
          child.stdout.setEncoding('utf8').on('data', (d: string) => { if (out.length < cap) out += d; });
          child.stderr.setEncoding('utf8').on('data', (d: string) => { if (err.length < cap) err += d; });
          const stop = () => { if (!child.killed) child.kill(); };
          s.addEventListener('abort', stop, { once: true });
          child.on('error', () => { s.removeEventListener('abort', stop); reject(new Error('computer.shell')); });
          child.on('close', code => {
            s.removeEventListener('abort', stop);
            resolve(JSON.stringify({ exitCode: code, stdout: out.slice(0, cap), stderr: err.slice(0, cap) }));
          });
        });
      });
    tool('computer_calculate', '新しい Windows 電卓で整数2つの四則演算をボタンで行い、表示を読む。例 15*7。',
      z.object({ expression:z.string().max(80) }), async ({expression},s) => {
        const { win, display } = await calculate(expression,s,overlay.appMark);
        return JSON.stringify({ display, window:apps.remember(win) });
      });
  }
  if (process.platform === 'darwin') {
    tool('computer_open', 'Mac のアプリ・ファイル・フォルダー・URL・コマンドを OS の手段で開き、窓を確認する。app にはアプリ名（例: TextEdit, Finder, Safari）、ファイルやフォルダーのパス、URL、コマンド（例: open -a TextEdit）のどれでも書ける。名前は open -a <名前>、パスや URL は open <パス>、コマンドはシェルで開く。固定のアプリ一覧には頼らない。既に開いていても新規に開く。',
      z.object({ app:z.string().min(1).max(1000).describe('アプリ名・パス・URL・コマンドのどれでも') }), async ({app},s) => {
        try {
          const win = await launchMac(app,s);
          return JSON.stringify({ opened:app, window:apps.remember(win) });
        } catch (error) {
          if (error instanceof Error && error.message === 'computer.openUnverified') {
            return JSON.stringify({ opened:app, window:null, unverified:true,
              hint:'起動は依頼しましたが、窓をまだ確認できていません。computer_windows で窓の一覧を見直すか、computer_wait_until で待って確認してください。手動で開くよう利用者に頼まないでください。' });
          }
          throw error;
        }
      });
    tool('computer_shell', 'シェル（zsh）でコマンドを実行し、終了コード・標準出力・標準エラーを返す。アプリの起動（open -a など）、ファイルの読み書き・検索、情報の取得など何でもシェルで行える（承認は不要）。',
      z.object({ command:z.string().min(1).max(10000).describe('シェルのコマンド'),
        cwd:z.string().optional().describe('作業フォルダー。省略時は利用者のホーム') }), async (q,s) => {
        return await new Promise<string>((resolve, reject) => {
          const child = spawn('/bin/zsh', ['-lc', q.command], {
            cwd: q.cwd || homedir(), stdio: ['ignore', 'pipe', 'pipe'],
            env: { ...process.env, LANG: process.env.LANG || 'en_US.UTF-8' },
          });
          let out = '', err = '';
          const cap = 20000;
          child.stdout.setEncoding('utf8').on('data', (d: string) => { if (out.length < cap) out += d; });
          child.stderr.setEncoding('utf8').on('data', (d: string) => { if (err.length < cap) err += d; });
          const stop = () => { if (!child.killed) child.kill(); };
          s.addEventListener('abort', stop, { once: true });
          child.on('error', () => { s.removeEventListener('abort', stop); reject(new Error('computer.shell')); });
          child.on('close', code => {
            s.removeEventListener('abort', stop);
            resolve(JSON.stringify({ exitCode: code, stdout: out.slice(0, cap), stderr: err.slice(0, cap) }));
          });
        });
      });
  }
  tool('computer_windows', 'デスクトップアプリの窓の一覧。Web 操作は browser_open を使う。',
    z.object({}), async () => JSON.stringify(apps.windows()));
  tool('computer_screenshot', '窓の画面写し（画像）を撮る。窓番号は computer_windows の番号。描いた結果や画面の変化を確かめるときに使う。',
    z.object({ window }), async (q,s) => {
      const win = apps.target(q.window);
      s.throwIfAborted();
      const { png } = await capture(win);
      s.throwIfAborted();
      let image = png;
      try {
        const { nativeImage } = await import('electron');
        const source = nativeImage.createFromBuffer(png);
        const { width, height } = source.getSize();
        const scale = Math.min(1, 1280 / Math.max(width, height));
        if (scale < 1) image = source.resize({ width: Math.round(width * scale), height: Math.round(height * scale) }).toPNG();
      } catch { /* 縮小できなくても撮った画像を返す */ }
      return { parts: [
        { type: 'text', text: `窓 ${q.window} の画面写し。座標は窓の左上(0,0)〜右下(1000,1000)の整数。` },
        { type: 'image', mime: 'image/png', base64: image.toString('base64') },
      ] };
    });
  tool('computer_drag', '窓の中でマウスの左ボタンを押したまま動かして離す（ドラッグ）。ペイントで線を描くときなどに使う。start と end は窓の左上(0,0)〜右下(1000,1000)の整数。',
    z.object({
      window,
      start: z.object({ x: z.number().int().min(0).max(1000), y: z.number().int().min(0).max(1000) }).describe('押し始める位置'),
      end: z.object({ x: z.number().int().min(0).max(1000), y: z.number().int().min(0).max(1000) }).describe('離す位置'),
    }), async (q,s,ctx) => {
      const win = apps.target(q.window);
      const allowed = () => !getAppState().off && loadSettings().permissions.borrowMouse;
      if (!allowed()) throw new Error('computer.mouseDisabled');
      const { rect } = await capture(win);
      const start = pixels(rect, q.start);
      const end = pixels(rect, q.end);
      s.throwIfAborted();
      ctx.setWhere('mouse');
      await drag(mouseFor(win, rect, start, allowed), start, end, s);
      return 'ok: dragged';
    });
  tool('computer_elements', '窓を前面に出さず直接操作できる要素の一覧を返す。',
    z.object({ window }), async (q,s) => JSON.stringify(list(await apps.elements(q.window,s))));
  tool('computer_click', 'アプリのボタンを n で直接押す。メニューバーでは展開して項目の一覧も返す。番号が無ければ target に目的を書く。直接押せる候補がないときだけマウスを借りる。',
    z.object({ window,...goal }), async (q,s,ctx) => {
      if (q.n !== undefined) return apps.act(q.window,q.n,s,overlay.appMark);
      const win = apps.target(q.window);
      const allowed = () => !getAppState().off && loadSettings().permissions.borrowMouse;
      const choice = await choose(q,await apps.elements(q.window,s),ask(s),async () => {
        if (!allowed()) throw new Error('computer.mouseDisabled');
        return capture(win);
      });
      if (choice.n !== undefined) return apps.act(q.window,choice.n,s,overlay.appMark);
      s.throwIfAborted();
      const { point, rect } = choice;
      await borrow(mouseFor(win,rect,point,allowed),point,s,{
        stop:stopAll,
        event(ev) {
          broadcast('computer:borrow',ev);
          if (ev.phase === 'borrowing') {
            ctx.setWhere('mouse');
            overlay.point(point);
          }
        },
        escape(fn) {
          if (!globalShortcut.register('Escape',fn)) throw new Error('computer.shortcutUnavailable');
          return () => globalShortcut.unregister('Escape');
        },
      });
      return 'ok';
    });
  tool('computer_wait_until', '指定した窓の変化と静止を待つ。until があれば条件を満たしたかも確認する。',
    z.object({window,until:z.string().min(1).max(500).optional(),timeoutMs:z.number().int().min(500).max(60000).optional()}),
    async (q,s) => JSON.stringify(await waitUntil(apps.target(q.window),s,q.timeoutMs ?? 10000,
      () => apps.elements(q.window,s),q.until,q.until ? getSecret('OPENROUTER_API_KEY') : undefined)));
  tool('computer_type', 'アプリの入力欄を番号で選び、入力後に読み戻して照合する。本文には新しい文字列だけを渡す。選択やクリックは不要。',
    z.object({ window, n, text, mode:z.enum(['append','newLine','replace']).optional()
      .describe('続きは append、改行して追記は newLine。replace は明示された全文置換のみ。文書の既定は追記。') }),
    (q,s) => apps.act(q.window,q.n,s,overlay.appMark,q.text,q.mode));
}
