// Pleiad の PC 操作（core の computer-use と desktop/computer・computer-overlay）を、単一の Electron の main で組み立てる。
// Pleiad は core（utilityProcess）と main の 2 プロセスを messages でつなぐ。Albireo は同じ main の中で、
// 2 つの EventEmitter を組にして同じ形のメッセージを渡す（境目の薄いつなぎはこのファイルの pair だけ）。
// 組み立ては Pleiad の desktop/main.cjs（attachComputerService・attachComputerOverlay）と core/server.mjs（lock・bridge）に合わせる。
import { appendFile } from 'node:fs';
import { makeClickThrough } from '../windows/mouse';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { app, BrowserWindow, globalShortcut, nativeImage, screen } from 'electron';
import { ComputerError, parentPortComputer } from '../../pleiad/core/computer-use/driver.mjs';
import { SHOT_LIMITS } from '../../pleiad/core/computer-use/coords.mjs';
import { createComputerLock } from '../../pleiad/core/computer-use/lock.mjs';
import { createShots } from '../../pleiad/core/computer-use/shots.mjs';
import { createComputerBridge } from '../../pleiad/core/computer-bridge.mjs';
import { moved } from '../../pleiad/desktop/computer/drag.cjs';
import { attachComputerService } from '../../pleiad/desktop/computer/service.cjs';
import { attachComputerOverlay } from '../../pleiad/desktop/computer-overlay.cjs';
import { loadWin32 } from '../../pleiad/desktop/computer/win32.cjs';
// Albireo のほかの所は Pleiad の写し（src/pleiad/）を直接読まず、ここを通す（差し込み口はこのファイル 1 つ）。
export { computerInstructions } from '../../pleiad/core/computer-bridge.mjs';
export { createBrowserBridge, browserTools, downloadTools, fillSecretTool, BROWSER_WAIT_SLICE_MS } from '../../pleiad/core/browser-bridge.mjs';
export { createChromeHandoffs } from '../../pleiad/core/chrome/handoff.mjs';
export { createSecretFill } from '../../pleiad/core/secret-fill.mjs';
export { normalizeSite, siteMatches } from '../../pleiad/core/secrets.mjs';
export { COMPUTER_TOOL_NAMES, computerTools } from '../../pleiad/core/computer-use/tools.mjs';
export { claimToken } from '../../pleiad/core/mcp-token.mjs';
export { browserConfigFile, browserEnvironment, browserInstruction, settleBrowserEnvironment, stopBrowserDaemon } from '../../pleiad/core/agent-browser.mjs';
export { createChromeDownloads } from '../../pleiad/core/chrome/downloads.mjs';
export { agentT } from '../../pleiad/core/i18n.mjs';
export { createShellBridge, shellTools, SHELL_TOOL_NAMES } from '../../pleiad/core/shell-bridge.mjs';
export { nativeInstructionEntries } from '../../pleiad/core/context-session.mjs';
export { scanContext } from '../../pleiad/core/context-scan.mjs';
export { matchesGlobs } from '../../pleiad/core/context-settings.mjs';
export { redactForPeer } from '../../pleiad/core/redact.mjs';
export { computerMarker } from '../../pleiad/core/computer-use/display.mjs';
import { broadcast } from '../ipc/handle';
import { beginAiAct } from '../windows/ai-acting';
import { screenDecider } from './screen-decision';
import { macBackend } from './platform/darwin';
import { createSelfGuard } from './self-guard';
import { panelFocus } from './foreground';
import { selfSurfaces } from './self-surfaces';
import { previewWindowFocused } from '../content/preview-window-registry';

/* eslint-disable @typescript-eslint/no-explicit-any -- Pleiad の JS の部品の境目 */
type Any = any;

/** Albireo の方針は「常に全許可」。承認のカードは出さない（禁止アプリの一覧は Pleiad の判定のまま守る） */
const PREFS = { computerUse: { enabled: true, allowAllApps: true, introduced: true } };
export const AGENT = { id: 'albireo', label: 'Albireo', approvals: 'none' };
/**
 * 人がマウスを動かして返した後、手がこの秒数止まっていたら借り直す（画面には出さない）。
 * 以前の「借りる前の 3 秒の予告」（NOTICE_SECONDS）の値をそのまま使う（承認済み 2026-12-17、02-2）
 */
export const HAND_STILL_SECONDS = 3;
const BROWSER = /(?:^|[\\/\s])(?:chrome|msedge|firefox|opera|brave|vivaldi|arc)(?:\.exe)?\b|google chrome|microsoft edge/i;
const BROWSER_HINT = 'Web pages use the dedicated Chrome window: run agent-browser from the shell (e.g. agent-browser open <url>). Do not open the person\'s browser with open_application.';
/** カーソルの位置を見る間隔。人がマウスを動かしたら、次の入力の前に止められる短さ */
const HUMAN_WATCH_MS = 50;

/** AI が見た最後の画面の撮影（screenshot の道具の 1 枚。zoom・判定・待ちの撮影は除く）。screen_annotate の画素の座標の元 */
export interface LastShot { display: number | undefined; scale: number; origin: { x: number; y: number }; width: number; height: number }
/** screenshot の道具の撮影か（zoom は region、wait_until は gray、判定の撮影は小さい上限で撮る） */
export const isToolShot = (args: Any) => !args?.region && !args?.gray && !args?.upscale && args?.maxEdge === SHOT_LIMITS.maxEdge;

/** core 側（driver の parentPort の形: { data }）と main 側（worker の形: そのまま）の組 */
function pair() {
  const core = new EventEmitter() as Any;
  const host = new EventEmitter() as Any;
  core.postMessage = (message: unknown) => setImmediate(() => host.emit('message', message));
  host.postMessage = (message: unknown) => setImmediate(() => core.emit('message', { data: message }));
  return { core, host };
}

export interface Turn { turnId: string; sessionId: string; title: string; signal: AbortSignal }

/**
 * onEscape: PC 操作中に Esc を押したとき。Pleiad は PC 操作だけを止めるが、Albireo の止めるは 1 つ（■・止めるキーと同じく作業ごと止める。
 * ui-rules 13「マウスを借りている間は Esc だけでも止まる」）
 */
export function createComputerHost({ current, onEscape }: { current: () => Turn | undefined; onEscape?: () => void }) {
  const log = (...args: unknown[]) => console.warn('[computer]', ...args);
  const { core, host } = pair();

  // main 側（Pleiad の desktop/main.cjs と同じ順）
  let win32: Any = null, reason = 'native';
  try { win32 = loadWin32(); } catch (error) { reason = (error as Any)?.reason ?? 'native'; }
  let backend: Any = null;
  if (process.platform === 'darwin') {
    try { backend = macBackend().raw; reason = 'native'; } catch { reason = 'native'; }
  }
  let overlay: Any = null;
  const escape = { suspend: () => overlay?.suspendEscape() ?? (() => {}) };
  const service: Any = attachComputerService(host, { electron: { screen, nativeImage }, app, log, win32, backend, reason, escape });
  overlay = attachComputerOverlay(host, {
    electron: { BrowserWindow, globalShortcut, screen },
    makeClickThrough,
    onEscape: (owner: string | null) => {
      log('Escape pressed; stopping the operation');
      const result = service.escape({ owner, notify: false });
      setImmediate(() => onEscape?.());
      return result;
    },
    page: join(app.getAppPath(), 'resources/pleiad/computer-overlay.html'),
    preload: join(app.getAppPath(), 'resources/pleiad/computer-overlay-preload.cjs'),
  });

  // core 側（Pleiad の core/server.mjs と同じ組み方）
  const driver: Any = parentPortComputer(core);
  const lock: Any = (createComputerLock as Any)({
    onArm: (owner: string | null) => driver.arm(owner),
    onStop: (owner: string | null) => driver.stop(owner),
  });
  driver.onEscape((owner: string) => lock.escape(owner));
  driver.onReady(() => lock.reset());

  // Albireo の足し: マウスとキーボードを借りる知らせと、借りている間の人の手の見張り。
  // 借りるときは数えずにすぐ借りて知らせる（borrowing。承認済み 2026-12-17 の 02）。
  // 人がマウスを動かしたらマウスだけ返し、作業は止めない（yielded）。次に入力するときは、
  // 人の手が HAND_STILL_SECONDS 止まるのを待ってから借り直す（again）。止めるのは ■・Esc・止めるキーだけ
  let notified: string | undefined;
  let watching: string | undefined;
  /** 人に返している持ち主（次の入力の前に、手が止まるのを待って借り直す） */
  let yielded: string | undefined;
  // 人の手の見分けはカーソルの位置で行う。最後の入力の時刻（GetLastInputInfo）は、モデルがシェルから送ったキー
  // （貼り付けなど）も人の入力に数えてしまい、実機で絵を描く途中に止まった
  let busy = 0;
  let ownCursor: { x: number; y: number } | null = null;
  let watchTimer: NodeJS.Timeout | undefined;
  const cursor = () => { try { return win32?.cursor?.() ?? backend?.cursor?.() ?? null; } catch { return null; } };

  function settled() { ownCursor = cursor(); }
  /** 人に返す: 押したままを離し（Pleiad の Esc の releaseAll。止めた印は付けない）、知らせを「返しました」にする */
  function yieldTo(owner: string) {
    clearInterval(watchTimer);
    log('the person moved the mouse; returning it and keeping the work going');
    service.releaseAll();
    yielded = owner;
    broadcast('computer:borrow', { phase: 'yielded' });
  }
  function watchHuman(owner: string) {
    watching = owner;
    clearInterval(watchTimer);
    settled();
    if (!ownCursor) return;
    watchTimer = setInterval(() => {
      if (busy > 0) return;
      const now = cursor();
      if (now && ownCursor && moved(now, ownCursor)) yieldTo(owner);
    }, HUMAN_WATCH_MS);
  }
  function returned() {
    clearInterval(watchTimer);
    // 人へ返したまま終わったときも、知らせを閉じる
    if (watching || yielded) broadcast('computer:borrow', { phase: 'returned' });
    watching = undefined;
    yielded = undefined;
  }
  /** 見張りの間隔ごとにカーソルを見る。each が true を返したら終える。止めたら reject */
  function poll(each: () => boolean, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      const timer = setInterval(() => { if (each()) { done(); resolve(); } }, HUMAN_WATCH_MS);
      const abort = () => { done(); reject(new Error('stopped')); };
      const done = () => { clearInterval(timer); signal?.removeEventListener('abort', abort); };
      if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
    });
  }
  /** 人の手が HAND_STILL_SECONDS 続けて止まる（カーソルが動かない）まで待つ。動いたら数え直す */
  function still(signal?: AbortSignal) {
    let last = cursor();
    let since = Date.now();
    return poll(() => {
      const now = cursor();
      if (now && last && moved(now, last)) since = Date.now();
      last = now;
      return Date.now() - since >= HAND_STILL_SECONDS * 1000;
    }, signal);
  }
  /** 入力の前に借りる。初めはすぐ借りる。人に返していたら、手が止まるのを待ってから借り直す（返している間の入力はここで待つ） */
  async function notice(owner: string, signal?: AbortSignal) {
    if (notified === owner && yielded !== owner) return;
    const again = yielded === owner;
    if (again) await still(signal);
    notified = owner;
    yielded = undefined;
    broadcast('computer:borrow', { phase: 'borrowing', ...(again ? { again: true } : {}) });
    watchHuman(owner);
  }
  // Albireo 自身を操作しない（self-guard.ts）。Pleiad の禁止一覧（エージェント自身）は self を見ないので、差し込み口はこの包みにする。
  // 座標は Windows では物理画素、窓の四角は DIP なので変える（Mac はどちらも point）
  const selfGuard = (owner: string) => createSelfGuard({
    surfaces: () => selfSurfaces(win32),
    onBlocked: hit => {
      log('self-guard', hit);
      const dir = app.getPath('userData');
      if (dir) appendFile(join(dir, 'self-guard.jsonl'), JSON.stringify({ at: new Date(), ...hit }) + '\n',
        err => { if (err) log('self-guard log', err.code); });
    },
    toDip: p => process.platform === 'win32' ? screen.screenToDipPoint(p) : p,
    cursor: async () => (await driver.call(owner, 'cursor', {})) ?? null,
    foregroundIsSelf: async () => {
      const foreground = (await driver.call(owner, 'foreground', {}))?.app;
      return foreground?.self === true && !previewWindowFocused();
    },
  });
  const focus = win32 ? panelFocus(win32, BROWSER) : undefined;
  let lastShot: LastShot | null = null;
  const guarded: Any = {
    ...driver,
    async call(owner: string, op: string, args: Any) {
      if (op === 'screenshot') {
        const r = await call(owner, op, args);
        if (isToolShot(args) && r && Number.isFinite(r.scale) && r.origin) {
          lastShot = { display: typeof args?.display === 'number' ? args.display : undefined, scale: r.scale, origin: { x: r.origin.x, y: r.origin.y }, width: r.width, height: r.height };
        }
        return r;
      }
      return call(owner, op, args);
    },
  };
  async function call(owner: string, op: string, args: Any) {
      // Albireo の方針: 人のブラウザーは前に出さず、マウスでも操作しない。Web は専用の Chrome をシェルの agent-browser で使う
      if (op === 'launch' && BROWSER.test(`${args?.app?.path ?? ''} ${args?.app?.id ?? ''} ${args?.app?.name ?? ''}`)) {
        throw new ComputerError('failed', BROWSER_HINT);
      }
      // AI の操作の間は印を付ける（メインの窓の焦点が外れても、人がほかのアプリを押したのと分ける。windows/ai-acting.ts）
      const signal = current()?.signal;
      const end = beginAiAct();
      try {
        if (op === 'screenshot' || op === 'foreground' || op === 'appAt' || op === 'input') focus?.start(owner);
        // 点が Albireo 自身の見えている UI の上、またはキー入力の前面が Albireo 自身なら断る（foreground の問い合わせは断らない）
        if (op === 'appAt' || op === 'input') await selfGuard(owner).check(op, args);
        signal?.throwIfAborted();
        if (op !== 'input') return await driver.call(owner, op, args);
        await notice(owner, signal);
        signal?.throwIfAborted();
        busy++;
        try {
          const result = await driver.call(owner, op, args);
          if (result?.yieldedAt) yieldTo(owner);
          return result;
        } finally { busy--; settled(); }
      } finally { end(); }
  }

  /**
   * 前にあるアプリ・窓の見分け（AI の書き込みを、人がほかのアプリへ移ったら消すため）。Albireo 自身の窓や分からないときは null。
   * Windows は前の窓（HWND）、Mac は前のアプリ。窓の中心がある画面だけを対象にする。
   */
  async function foreground() {
    const locate = (key: string, center?: Electron.Point) => {
      const display = center ? screen.getDisplayNearestPoint(center)
        : screen.getAllDisplays().length === 1 ? screen.getPrimaryDisplay() : null;
      return key && display ? { key, displayId: display.id } : null;
    };
    try {
      if (process.platform === 'win32' && win32?.foreground) {
        const hwnd = Number(win32.foreground());
        if (!hwnd) return null;
        const own = BrowserWindow.getAllWindows().some((w) => {
          if (w.isDestroyed()) return false;
          const h = w.getNativeWindowHandle();
          return Number(h.length >= 8 ? h.readBigUInt64LE(0) : h.readUInt32LE(0)) === hwnd;
        });
        if (own) return null;
        const r = win32.windowInfo(hwnd).rect;
        return locate(`hwnd:${hwnd}`, r ? screen.screenToDipPoint({
          x: Math.round((r.left + r.right) / 2), y: Math.round((r.top + r.bottom) / 2),
        }) : undefined);
      }
      if (process.platform === 'darwin' && backend?.apps?.foreground) {
        const fg = await backend.apps.foreground();
        if (!fg || fg.self || fg.pid === process.pid) return null;
        return locate(String(fg.id ?? fg.pid ?? ''), fg.window?.center);
      }
    } catch { /* 分からないときは見ない */ }
    return null;
  }

  const bridge: Any = createComputerBridge({
    driver: guarded, lock,
    shots: (createShots as Any)({ dataDir: app.getPath('userData') }),
    access: {
      getPrefs: async () => structuredClone(PREFS),
      sessionApps: async () => [],
      rememberSession: async () => {},
      rememberAlways: async () => {},
      markIntroduced: async () => {},
    },
    // 全許可なので呼ばれない。万一呼ばれたら断る（人に聞く画面が無い）
    askPermission: async () => ({ allow: false }),
    translate: (key: string) => key,
    decider: screenDecider,
  });

  return {
    bridge, lock, driver, service, win32, focus, foreground,
    /** AI が見た最後の画面の撮影（無ければ null） */
    lastShot: () => lastShot,
    /**
     * Albireo 自身の道具（シェル・要素）が走っている間は、シェルが送る Esc で Pleiad の Esc が働かないよう外す。
     * 人の手の見張りは休めない（長いシェルの実行中に人がマウスを動かしたら、その場で返す）。
     * 見張りを休めるのは、こちらの入力（driver の input）を送っている間だけ（call の busy）
     */
    async ownWork<T>(work: () => Promise<T>): Promise<T> {
      const resume = overlay?.suspendEscape?.() ?? (() => {});
      try { return await work(); } finally { resume(); }
    },
    /** ターンの終わり: ロックを外し、押したままを離し、借りたマウスを返す */
    endTurn(turnId: string) {
      // Windows の releaseAll だけでは進行中のドラッグは止まらない。Esc と同じく入力も取り消す。
      if (current()?.signal.aborted) service.escape({ owner: turnId, notify: false });
      if (lock.endTurn(turnId)) driver.turnEnded(turnId);
      if (notified === turnId) notified = undefined;
      returned();
    },
    /** 止めるキー・星・キャラの「止める」: 走っている操作を全部止め、押したままを離す */
    stopAll() {
      lock.stopAll('stop');
      service.escape({ notify: false });
      returned();
    },
    dispose() {
      returned();
      overlay?.close();
      service.detach?.();
    },
  };
}

export type ComputerHost = ReturnType<typeof createComputerHost>;
