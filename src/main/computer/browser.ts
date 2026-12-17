// Pleiad core/agent-browser.mjs の専用セッション・常駐デーモン。人の Chrome には接続しない。
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { readFile, rm } from 'node:fs/promises';
import type { Point } from './grounding';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { sessionEnvironment } from './env';
import type { Element } from './platform/types';

/** 専用セッションに使う Chrome / Edge の候補。Mac は /Applications と ~/Applications を見る。 */
export function browserCandidates(env: NodeJS.ProcessEnv = process.env, platform = process.platform, home = homedir()) {
  if (platform === 'darwin') return [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    join(home, 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    join(home, 'Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'),
  ];
  return [
    env.ProgramFiles && join(env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
    env['ProgramFiles(x86)'] && join(env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
  ].filter((path): path is string => !!path);
}

export function browserPath(env: NodeJS.ProcessEnv = process.env, platform = process.platform, home = homedir()) {
  return browserCandidates(env, platform, home).find(existsSync);
}

type Ref = { name: string; role: string };
type Snapshot = { refs?: Record<string, Ref>; snapshot?: string; origin?: string };
type Box = { x: number; y: number; width: number; height: number };
type Result = Snapshot & Box & { url?: string; port?: number; result?: unknown };
type Reply = { success: boolean; result: Result };
// ページを開いて何が表示されたかを見出しで返す。クリック候補とは分け、本文や入力内容は拾わない。
const headings = `Array.from(document.querySelectorAll('h1,h2,h3,[role="heading"]'))
  .filter(e=>e.getClientRects().length).slice(0,12)
  .map(e=>({level:e.getAttribute("aria-level") || e.tagName, name:(e.innerText||e.textContent||'').trim().slice(0,200)}))`;

export function elements(data: Snapshot): Element[] {
  const disabled = new Set((data.snapshot ?? '').split('\n')
    .filter(line => /\[[^\]]*\bdisabled\b[^\]]*\]/.test(line)).map(line => /ref=e(\d+)/.exec(line)?.[1]));
  return Object.entries(data.refs ?? {}).flatMap(([id, { role, name }]) => {
    if (!/^e\d+$/.test(id) || disabled.has(id.slice(1))) return [];
    const fillable = ['textbox','combobox','searchbox','spinbutton'].includes(role);
    const actionable = fillable || ['link','button','checkbox','radio','switch','tab','option','menuitem',
      'menuitemcheckbox','menuitemradio','treeitem'].includes(role);
    if (!actionable || (!name && !fillable)) return [];
    return [{ n: Number(id.slice(1)), role, name: name || '', fillable, actionable, rect: {x:0,y:0,w:0,h:0} }];
  });
}

export class Browser {
  private readonly env: NodeJS.ProcessEnv;
  private started = false;
  private last?: { url: string; items: Element[] };

  constructor(private readonly exe: string, dir: string) {
    const browser = browserPath();
    mkdirSync(join(dir,'socket'), { recursive: true });
    this.env = sessionEnvironment(dir);
    // 見つからないときは渡さない（空文字を渡すと agent-browser が実行ファイルを開こうとする）
    if (browser) this.env.AGENT_BROWSER_EXECUTABLE_PATH = browser;
  }

  // 入力文はコマンドラインに置かない。デーモンがパイプを継いでも exit で回収する。
  private async batch(signal: AbortSignal, ...commands: string[][]) {
    signal.throwIfAborted();
    this.started = true;
    return new Promise<Result[]>((resolve, reject) => {
      const child = spawn(this.exe, ['--json','batch','--json','--bail'], {
        env: this.env, windowsHide: true, signal, timeout: 25000,
      });
      let output = '';
      const fail = () => reject(new Error('computer.browser'));
      child.stdin.on('error', fail);
      child.stdin.end(JSON.stringify(commands));
      child.stderr.resume();
      child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
      child.on('error', fail).on('exit', () => {
        child.stdout.destroy();
        child.stderr.destroy();
        try {
          const replies: Reply[] = JSON.parse(output);
          if (replies.length !== commands.length || !replies.every(r => r.success)) return fail();
          resolve(replies.map(r => r.result));
        } catch { fail(); }
      });
    });
  }

  async close() {
    if (!this.started) return;
    this.last = undefined;
    await this.batch(AbortSignal.timeout(4000), ['close']).catch(() => {});
    this.started = false;
  }

  reset() { this.last = undefined; }

  async open(url: string, signal: AbortSignal, newTab = false) {
    const u = new URL(url);
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new Error('computer.url');
    this.last = undefined;
    // tab new URL はナビゲーションを待たず about:blank を返す。open で遷移を待つ。
    if (newTab) await this.batch(signal, ['tab','new'], ['open',u.href]);
    else await this.batch(signal, ['open',u.href]);
    const page = await this.snapshot(signal);
    if (!/^https?:/.test(page.url)) throw new Error('computer.pageUnverified');
    return page;
  }

  async snapshot(signal: AbortSignal) {
    const [location, data, titles] = await this.batch(signal, ['get','url'], ['snapshot','-i'], ['eval',headings]);
    if (!location.url || !data.snapshot && !data.refs) throw new Error('computer.browser');
    this.last = { url:location.url, items:elements(data) };
    return { ...this.last, headings:titles.result };
  }

  async act(n: number, signal: AbortSignal, mark: (item: Element) => void, text?: string) {
    const previous = this.last;
    const item = previous?.items.find(i => i.n === n);
    if (!item || (text !== undefined && !item.fillable)) throw new Error('computer.number');
    // 描画し直しで番号が別の要素に割り当てられた場合は押さない。
    const current = await this.snapshot(signal);
    const check = current.items.find(i => i.n === n);
    if (current.url !== previous?.url || check?.role !== item.role || check.name !== item.name) {
      throw new Error('computer.stale');
    }
    const ref = '@e' + n;
    const [box] = await this.batch(signal, ['get','box',ref]);
    mark({ ...item, rect: { x: box.x, y: box.y, w: box.width, h: box.height } });
    this.last = undefined;
    await this.batch(signal, text === undefined ? ['click',ref] : ['fill',ref,text]);
    return this.snapshot(signal);
  }

  async press(key: string, signal: AbortSignal) {
    await this.batch(signal, ['press',key]);
    return this.snapshot(signal);
  }

  // 今のタブを閉じる。残りのタブがあればそのページを返し、無ければ専用ブラウザーを終了して undefined を返す。
  async closeTab(signal: AbortSignal) {
    this.last = undefined;
    try {
      await this.batch(signal, ['tab','close']);
    } catch {
      signal.throwIfAborted();
      await this.close();
      return undefined;
    }
    try {
      return await this.snapshot(signal);
    } catch {
      signal.throwIfAborted();
      await this.close();
      return undefined;
    }
  }

  async capture(signal: AbortSignal) {
    const path = join(tmpdir(), randomUUID()+'.png');
    try {
      const [size] = await this.batch(signal, ['eval','[innerWidth,innerHeight]'], ['screenshot',path]);
      const [w,h] = size.result as number[];
      const png = await readFile(path);
      return { png, rect:{ x:0,y:0,w,h } };
    } finally { await rm(path,{force:true}); }
  }

  async clickPoint(point: Point, signal: AbortSignal) {
    const url = this.last?.url;
    const current = await this.snapshot(signal);
    if (url !== current.url || current.items.some(i => i.name)) throw new Error('computer.stale');
    await this.batch(signal,['mouse','move',String(point.x),String(point.y)],['mouse','down'],['mouse','up']);
    return this.snapshot(signal);
  }

  async stream(signal: AbortSignal) {
    const [status] = await this.batch(signal, ['stream','status']);
    if (!status.port) throw new Error('computer.preview');
    return status.port;
  }
}
