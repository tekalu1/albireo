// ブラウザー: Pleiad と同じく、エージェントがシェルから agent-browser の CLI を直接使う（core/agent-browser.mjs）。
// Pleiad は PC の Chrome へ中継（CDP）でつなぐ。Albireo には中継が無いので、agent-browser が専用のプロファイル（<userData>/chrome）で
// 窓のある Chrome を自分で起こす（設定ファイルに headed・profile・executablePath を書く）。人が見たいときは、その窓をそのまま前に出す。
// albireo_computer の close_browser_window・list_downloads・fill_secret（core/browser-bridge.mjs）の中身は、その Chrome に CDP でつないで行う。
import { existsSync, statSync, copyFileSync, mkdirSync, readFileSync, watch as watchDir, type FSWatcher } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { execFile } from 'node:child_process';
import { agentT, browserConfigFile, browserEnvironment, browserInstruction, createChromeDownloads, settleBrowserEnvironment, stopBrowserDaemon } from './pleiad-host';
import { getSecret, listSecrets } from '../store/secrets';
import { browserExecutable } from './helper';

/* eslint-disable @typescript-eslint/no-explicit-any -- CDP と Pleiad の JS の部品の境目 */
type Any = any;

/** 会話は 1 本なので、agent-browser の設定の置き場・ダウンロードの記録の持ち主は 1 つ */
export const SESSION = 'albireo';
const AGENT_BROWSER_VERSION = '0.39.1';

/** 専用の窓に使う Chrome / Edge の候補。Mac は /Applications と ~/Applications を見る。 */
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

export const browserPath = (env: NodeJS.ProcessEnv = process.env, platform = process.platform, home = homedir()) =>
  browserCandidates(env, platform, home).find(existsSync);

/** 最小の CDP の口（ブラウザー全体の WebSocket。flatten のセッションで各タブへ送る） */
class Cdp {
  private next = 0;
  private pending = new Map<number, { resolve(v: Any): void; reject(e: Error): void }>();
  private listeners = new Set<(method: string, params: Any) => void>();
  closed = false;
  private constructor(private ws: WebSocket) {
    ws.addEventListener('message', event => {
      const m = JSON.parse(String(event.data));
      if (m.id !== undefined) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) p?.reject(new Error(m.error.message)); else p?.resolve(m.result);
      } else for (const fn of this.listeners) fn(m.method, m.params);
    });
    ws.addEventListener('close', () => {
      this.closed = true;
      for (const p of this.pending.values()) p.reject(new Error('cdp closed'));
      this.pending.clear();
      for (const fn of this.listeners) fn('closed', null);
    });
  }
  static open(url: string) {
    // 開く手前で止まった WebSocket を待ち続けない。Pleiad の core/remote/device-link.mjs の openRelaySocket の openTimeoutMs と同じ
    return new Promise<Cdp>((resolve, reject) => {
      const ws = new WebSocket(url);
      const timer = setTimeout(() => { ws.close(); reject(new Error('cdp timeout')); }, CDP_OPEN_TIMEOUT_MS);
      ws.addEventListener('open', () => { clearTimeout(timer); resolve(new Cdp(ws)); }, { once: true });
      ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('cdp error')); }, { once: true });
    });
  }
  send(method: string, params: object = {}, sessionId?: string): Promise<Any> {
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }));
    });
  }
  on(fn: (method: string, params: Any) => void) { this.listeners.add(fn); }
  close() { this.ws.close(); }
}

// 値はページの中でだけ使い、返すのは結果の印と origin だけ
const FILL = `(function (selector, value) {
  const el = selector ? document.querySelector(selector) : document.activeElement;
  if (!el) return { code: 'missing' };
  if (el.tagName === 'IFRAME') return { code: 'frame' };
  const input = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
  if (!input && !el.isContentEditable) return { code: 'notEditable' };
  el.focus();
  if (input) {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
    if (setter) setter.call(el, value); else el.value = value;
  } else el.textContent = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return { code: 'ok', origin: location.origin };
})`;

/** CDP の WebSocket を開くのを待つ上限。Pleiad の core/remote/device-link.mjs の openTimeoutMs（10_000）と同じ */
const CDP_OPEN_TIMEOUT_MS = 10_000;

export function createBrowser({ userData, locale }: { userData: string; locale: () => string }) {
  const profile = join(userData, 'chrome');
  const downloads: Any = createChromeDownloads();
  let cdp: Cdp | undefined;
  let connecting: Promise<Cdp | undefined> | undefined;

  /** エージェントのシェルが `agent-browser` で呼べる名前の実行ファイル（同梱のものを userData に写す） */
  function cli() {
    const source = browserExecutable();
    if (!source) return undefined;
    const exe = join(userData, 'computer', 'bin', process.platform === 'win32' ? 'agent-browser.exe' : 'agent-browser');
    if (!existsSync(exe) || statSync(exe).size !== statSync(source).size) {
      mkdirSync(dirname(exe), { recursive: true });
      copyFileSync(source, exe);
    }
    return exe;
  }

  const bridge = {
    pinTab: true,
    endpoint: async () => null,
    config: () => ({ headed: true, profile, ...(browserPath() && { executablePath: browserPath() }) }),
  };

  /** ターンの初めに: agent-browser の設定を書き、Windows はデーモンを先に起こす。エージェントのシェルに渡す環境を返す */
  async function environment(): Promise<NodeJS.ProcessEnv | null> {
    const exe = cli();
    if (!exe) return null;
    const env = await (browserEnvironment as Any)({
      bridge, dataDir: userData, sessionId: SESSION,
      daemon: process.platform === 'win32' ? { exe, version: AGENT_BROWSER_VERSION } : null,
      log: (line: string) => console.warn('[browser]', line),
    });
    if (!env) return null;
    const path = [dirname(exe), process.env.PATH ?? process.env.Path ?? ''].join(delimiter);
    return { ...env, PATH: path };
  }

  /** agent-browser が起こした Chrome の CDP（プロファイルの DevToolsActivePort）。起きていなければ undefined */
  async function connect(): Promise<Cdp | undefined> {
    if (cdp && !cdp.closed) return cdp;
    connecting ??= (async () => {
      try {
        const [port, path] = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split(/\r?\n/);
        const next = await Cdp.open(`ws://127.0.0.1:${Number(port)}${path}`);
        next.on((method, params) => {
          if (method === 'Browser.downloadWillBegin') {
            downloads.begin({ sessionId: SESSION, guid: params.guid, name: params.suggestedFilename, pageUrl: params.url });
          } else if (method === 'Browser.downloadProgress') downloads.progress(params);
          else if (method === 'closed') downloads.disconnected();
        });
        await next.send('Browser.setDownloadBehavior', { behavior: 'default', eventsEnabled: true });
        cdp = next;
        return next;
      } catch { return undefined; }
      finally { connecting = undefined; }
    })();
    return connecting;
  }

  /** agent-browser が今見ているタブ（get url と同じ URL のページ）。無ければ最初のページ */
  async function currentPage(c: Cdp): Promise<string | undefined> {
    const env = await environment();
    const url = await new Promise<string>(resolve => execFile('agent-browser', ['get', 'url'],
      { env: { ...process.env, ...env }, windowsHide: true, timeout: 5000 }, (_e, out) => resolve(String(out ?? '').trim())));
    const { targetInfos } = await c.send('Target.getTargets');
    const pages = (targetInfos as Any[]).filter(t => t.type === 'page');
    return (pages.find(t => t.url === url) ?? pages[0])?.targetId;
  }

  async function fillSecret(_sessionId: string, { item, field, selector }: { item: string; field: 'username' | 'password'; selector: string | null }) {
    const lc = locale();
    const t = (key: string, params?: object) => agentT(lc, `browserBridge.fillSecret.${key}`, params);
    const entry = listSecrets().find(s => s.name === item);
    if (!entry) return { ok: false, text: t('notFound', { item }) };
    if (!entry.user) return { ok: false, text: t('notLogin', { label: item }) };
    const value = field === 'username' ? entry.user : getSecret(item);
    if (!value) return { ok: false, text: t(field === 'username' ? 'noUsername' : 'noValue', { label: item }) };
    const c = await connect();
    if (!c) return { ok: false, text: t('noTab') };
    const targetId = await currentPage(c);
    if (!targetId) return { ok: false, text: t('noTab') };
    const { sessionId } = await c.send('Target.attachToTarget', { targetId, flatten: true });
    try {
      const { result } = await c.send('Runtime.evaluate', {
        expression: `${FILL}(${JSON.stringify(selector)}, ${JSON.stringify(value)})`, returnByValue: true,
      }, sessionId);
      const r = result?.value ?? {};
      if (r.code === 'ok') return { ok: true, text: t(field === 'username' ? 'doneUsername' : 'donePassword', { label: item, site: r.origin }) };
      if (r.code === 'missing') return { ok: false, text: t('missing', { selector: selector ?? '' }) };
      if (r.code === 'frame' || r.code === 'notEditable') return { ok: false, text: t(r.code) };
      return { ok: false, text: t('failed') };
    } finally { await c.send('Target.detachFromTarget', { sessionId }).catch(() => {}); }
  }

  /** ダウンロードの知らせを受けるため、agent-browser が Chrome を起こして DevToolsActivePort を書いたらすぐ CDP につなぐ（フォルダーの変化の知らせで動く） */
  let watcher: FSWatcher | undefined;
  function watchProfile() {
    if (watcher) return;
    try {
      mkdirSync(profile, { recursive: true });
      watcher = watchDir(profile, (_event, name) => { if (!name || String(name) === 'DevToolsActivePort') void connect(); });
      watcher.on('error', () => unwatchProfile());
    } catch { watcher = undefined; }
    void connect();
  }
  function unwatchProfile() {
    watcher?.close();
    watcher = undefined;
  }

  /** 専用の窓を閉じる: agent-browser のデーモンを止めると、デーモンが起こした Chrome も閉じる */
  async function closeWindow() {
    const state = await stopBrowserDaemon(dirname(browserConfigFile(userData, SESSION)));
    cdp?.close();
    cdp = undefined;
    if (state === 'alive' || state === 'unknown') return { failed: true };
    return { closed: state === 'stopped' };
  }

  /**
   * ターンの終わり（Pleiad の core/server.mjs の settleBrowserEnvironment と同じ）。
   * そのターンで agent-browser を呼ばなかった（デーモンが一度も起きていない）なら設定の置き場を消し、
   * 先に起こしたまま一度もタブを使っていないデーモンは止めてから消す。使った会話のデーモンは次のターンのため残す。
   * アプリの終了では止めない（Pleiad も止めない。デーモンは使われないまま BROWSER_IDLE_TIMEOUT_MS で自分から終わる）。
   *
   * Windows（回の初めにデーモンを先に起こす。environment）では何もしない。Pleiad は会話がたくさんあり、続かない会話のデーモンを残さないために止めるが、
   * Albireo の会話は 1 つ（SESSION）で、次の回も同じデーモンを使う。止めると、止めるときのプロセスの一覧（tasklist。実機の Windows で約 0.9 秒）が
   * 続けて頼んだ次の回の始めを待たせ（同じ置き場の順番待ち）、次の回はデーモンを起こし直していた（短い返事が 0.3 秒から 1.4〜1.7 秒）。
   * 残したデーモンは Chrome を起こすまで 14 MB ほどで、使われないまま BROWSER_IDLE_TIMEOUT_MS で自分から終わる（使った回のデーモンと同じ）。
   */
  async function settle(busy: () => boolean, platform = process.platform) {
    if (platform === 'win32') return;
    await (settleBrowserEnvironment as Any)({ bridge, dataDir: userData, sessionId: SESSION, busy })
      .catch((error: unknown) => console.warn('[browser]', error));
  }

  return {
    environment,
    connect,
    watchProfile,
    unwatchProfile,
    settle,
    fillSecret,
    closeWindow,
    downloads: {
      async list(sessionId: string, { wait }: { wait?: number }, _locale: string, signal: AbortSignal | null) {
        await connect();
        if (wait) await downloads.wait(sessionId, wait, signal);
        return downloads.list(sessionId);
      },
    },
    instruction: (env: NodeJS.ProcessEnv | null) => browserInstruction(env, locale(), agentT),
    dispose: () => { unwatchProfile(); cdp?.close(); },
  };
}

export type BrowserHost = ReturnType<typeof createBrowser>;
