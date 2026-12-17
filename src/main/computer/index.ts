// PC 操作とブラウザー（単位 C）。中身は Pleiad の computer use と agent-browser（src/main/pleiad/）で、
// albireo_computer の HTTP の MCP サーバー（server.ts）で、どのエージェントにも同じ道具を出す。
// Albireo が足すのは: 要素で直接押す道具（elements.ts）・シェルの run・止めるキー・3 秒の予告と人の入力での停止（host.ts）。
import { app, globalShortcut } from 'electron';
import type { ToolDef, ToolResult } from '@shared/tools';
import { computerInstructions } from '../pleiad/core/computer-bridge.mjs';
import { createBrowserBridge } from '../pleiad/core/browser-bridge.mjs';
import { getAppState, setAppState } from '../app-ipc';
import { registerStopHandler, stopAll } from '../stop-all';
import { handle } from '../ipc/handle';
import { loadSettings } from '../store/settings';
import { AGENT, createComputerHost, type ComputerHost, type Turn } from './host';
import { createBrowser, SESSION, type BrowserHost } from './browser';
import { createComputerServer, SERVER_NAME, type ComputerServer, type McpResult } from './server';
import { elementTools, shellTool, type LocalTool } from './elements';
import { Overlay } from './overlay';
import { win32 } from './platform/win32';

export { SERVER_NAME };

/** 常時の停止キー。Mac の Control+Alt+Escape は Option+Esc 系の強制終了と紛らわしいので別のキーにする。 */
export const stopShortcut = (platform = process.platform) => platform === 'darwin' ? 'Control+Alt+Backspace' : 'Control+Alt+Escape';

const locale = () => (loadSettings().lang === 'en' ? 'en' : 'ja');
/** 確認なしのモード（Pleiad の範囲 full・自律 never）。Albireo は常に全許可 */
const MODE = { scope: 'full', autonomy: 'never' };

let host: ComputerHost | undefined;
let browser: BrowserHost | undefined;
let server: ComputerServer | undefined;
let current: Turn | undefined;
let shellEnv: NodeJS.ProcessEnv | null = null;
let watch: NodeJS.Timeout | undefined;

/** 会話のターンの始まり（agents が呼ぶ）。ブラウザーの設定を書き、デーモンを先に起こす */
export async function beginComputerTurn(turnId: string, signal: AbortSignal) {
  current = { turnId, sessionId: SESSION, title: 'Albireo', signal };
  elements?.reset();
  shellEnv = await browser?.environment().catch(error => { console.warn('[browser]', error); return null; }) ?? null;
  // ダウンロードの知らせを受けるため、agent-browser が Chrome を起こしたらすぐ CDP につなぐ
  clearInterval(watch);
  watch = setInterval(() => { void browser?.connect(); }, 1000);
}

/** 会話のターンの終わり（agents が呼ぶ） */
export function endComputerTurn(turnId: string) {
  host?.endTurn(turnId);
  if (current?.turnId === turnId) current = undefined;
  clearInterval(watch);
}

/** エージェントのシェルに足す環境（agent-browser の接続先と PATH）。ターンの初めに作る */
export const computerShellEnv = () => shellEnv;

/** MCP の口（Claude Code の mcpServers などに渡す） */
export async function computerMcp() {
  if (!server) throw new Error('computer.unavailable');
  return server.endpoint();
}

/** system prompt に足す、道具の使い方（Pleiad の pleiad_computer の指示・ブラウザーの指示と、Albireo の要素の道具の案内） */
export function computerGuide(): string {
  const lc = locale();
  return [
    computerInstructions(lc, undefined, process.platform),
    lc === 'en'
      ? 'To operate a desktop app, first use computer_windows and computer_elements, and press or fill elements by number with computer_click and computer_type (no mouse; faster and more reliable). Only when an element cannot be found, use screenshot and the coordinate tools. To open an app, use open_application.'
      : 'デスクトップのアプリは、まず computer_windows と computer_elements で要素を探し、computer_click・computer_type で番号を指定して直接押す・入れる（マウスを使わないので速く確か）。要素が取れない・見つからないときだけ screenshot と座標の道具を使う。アプリを開くときは open_application を使う。',
    browser?.instruction(shellEnv ?? {}) ?? null,
  ].filter(Boolean).join('\n');
}

/** MCP の結果を Albireo の道具の結果（parts）にする */
function toResult(r: McpResult): ToolResult {
  return {
    parts: r.content.map(c => c.type === 'image'
      ? { type: 'image' as const, mime: c.mimeType, base64: c.data }
      : { type: 'text' as const, text: c.text }),
  };
}

/** 組み込みの客（Fireworks 直結・CLI の経路）に渡す道具。中身は albireo_computer を HTTP で呼ぶ */
export function computerToolDefs(): ToolDef[] {
  if (!server) return [];
  const s = server;
  return s.tools().map(t => ({
    name: t.name, description: t.description, inputSchema: t.inputSchema,
    run: async (input: unknown, ctx: { signal: AbortSignal }) => toResult(await s.call(t.name, input, ctx.signal)),
  }));
}

let elements: ReturnType<typeof elementTools> | undefined;

export function registerComputer(): void {
  const overlay = new Overlay();
  elements = elementTools(overlay);
  const local = elements.tools;
  const shell = shellTool(() => shellEnv ?? {});
  host = createComputerHost({ locale, current: () => current });
  browser = createBrowser({ userData: app.getPath('userData'), locale });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Pleiad の JS の部品の境目
  const browserBridge = (createBrowserBridge as any)({
    // hand_to_user は載せない（渡すのは close_browser_window・list_downloads・fill_secret だけ）。fill_secret は handoffs があるときだけ通る
    handoffs: { ask: () => {}, wait: async () => ({ kind: 'none' }) },
    closeWindow: () => browser!.closeWindow(),
    fillSecret: (sessionId: string, args: { item: string; field: 'username' | 'password'; selector: string | null }) => browser!.fillSecret(sessionId, args),
  });
  browserBridge.useDownloads(browser.downloads);
  server = createComputerServer({
    computerBridge: host.bridge, browserBridge,
    // シェルや要素の道具が送る入力（貼り付けのキーなど）を人の入力と取り違えないよう、走っている間は見張りを休める
    local: () => [...local, shell].map((tool): LocalTool => ({ ...tool, run: (args, signal) => host!.ownWork(() => tool.run(args, signal)) })),
    locale,
    owner: async () => {
      if (!current) throw new Error('この呼び出しがどの会話のターンにも結び付きません。');
      return { ...current, mode: MODE, ancestors: [], agent: AGENT };
    },
    before(name) {
      if (getAppState().off) return 'Albireo is off. Tools are not available.';
      if (!current) return undefined;
      setAppState({ state: 'operating', where: ['close_browser_window', 'list_downloads', 'fill_secret'].includes(name) ? 'browser' : 'app' });
      return undefined;
    },
  });

  const stop = () => {
    host?.stopAll();
    overlay.clear();
  };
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
  app.once('before-quit', () => {
    stop();
    clearTimeout(retry);
    clearInterval(fallback);
    clearInterval(watch);
    if (globalShortcut.isRegistered(shortcut)) globalShortcut.unregister(shortcut);
    elements?.close();
    browser?.dispose();
    server?.close();
    host?.dispose();
  });
}
