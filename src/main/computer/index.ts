// PC 操作とブラウザー（単位 C）。中身は Pleiad の computer use・agent-browser・シェル（src/pleiad/ の写し。読むのは pleiad-host.ts だけ）で、
// albireo_computer の HTTP の MCP サーバー（server.ts）で、どのエージェントにも同じ道具を出す。
// Albireo が足すのは: 要素で直接押す道具（elements.ts）・止めるキー・マウスを借りる知らせと、人がマウスを動かしたらマウスだけ返す見張り（pleiad-host.ts）。
import { getMainWindow } from '../windows/main-window';
import { app, globalShortcut } from 'electron';
import type { ToolDef, ToolResult } from '@shared/tools';
import type { OperatingWhere } from '@shared/app';
import { stopShortcut } from '@shared/stop-shortcut';
import { getAppState, setAppState } from '../app-ipc';
import { registerStopHandler, stopAll } from '../stop-all';
import { handle } from '../ipc/handle';
import { loadSettings } from '../store/settings';
import { workDir } from '../agents/native';
import { AGENT, agentT, computerInstructions, createBrowserBridge, createComputerHost, createShellBridge, redactForPeer, type ComputerHost, type Turn } from './pleiad-host';
import { createBrowser, SESSION, type BrowserHost } from './browser';
import { createComputerServer, SERVER_NAME, type ComputerServer, type McpResult } from './server';
import { elementTools, type KeyboardWindowTarget, type LocalTool } from './elements';
import { setScreenPointer } from '../pointer-sync';
import { Overlay } from './overlay';
import { screenTools, scrolls } from './screen-tools';
import { createAsks, type Asks } from './asks';
import { powershellGuide } from './guide';
import { createStopResumeGuard, type StopResumeGuard } from './stop-resume-guard';
import { installQuitWait } from '../quit';

export { SERVER_NAME, stopShortcut };

/* eslint-disable @typescript-eslint/no-explicit-any -- Pleiad の JS の部品の境目 */
type Any = any;

/** アプリの終了で、裏のシェルのジョブを止め終えるのを待つ上限。Pleiad の core/server.mjs の stopHeldChildren の 2500 と同じ */
const QUIT_STOP_WAIT_MS = 2500;

let stopKeyHeld = false;
/**
 * 止めるキーを握る。Pleiad の computer-overlay の Esc（ensureEscape・releaseEscape）と同じく、作業の間だけ握って終わったら離す
 * （ずっと握って人のキーを奪わない）。ほかのアプリが持っていて握れなければ、記録だけして見張らない（止めるのは ■ と星）。
 * 次の作業の始めにもう一度握りに行く
 */
function holdStopKey() {
  if (stopKeyHeld) return;
  let ok = false;
  try { ok = globalShortcut.register(stopShortcut(process.platform), () => stopAll('shortcut')); } catch (error) { console.warn('[computer] could not register the stop key:', error); }
  if (ok) stopKeyHeld = true;
  else console.warn('[computer] computer.shortcutUnavailable: another app holds the stop key; only the Stop button works');
}
function releaseStopKey() {
  if (!stopKeyHeld) return;
  stopKeyHeld = false;
  try { globalShortcut.unregister(stopShortcut(process.platform)); } catch { /* 解除済み */ }
}

const locale = () => (loadSettings().lang === 'en' ? 'en' : 'ja');
/** 確認なしのモード（Pleiad の範囲 full・自律 never）。Albireo は常に全許可 */
const MODE = { scope: 'full', autonomy: 'never' };

let host: ComputerHost | undefined;
// プレビューの表示記録にはパスや題を渡さない。
export async function foregroundBundle() {
  const key = (await host?.foreground())?.key;
  return key?.startsWith('bundle:') ? key : null;
}

let browser: BrowserHost | undefined;
let server: ComputerServer | undefined;
let shellBridge: Any;
let current: Turn | undefined;
let stopResume: StopResumeGuard | undefined;
let shellEnv: NodeJS.ProcessEnv | null = null;
/** 裏のジョブが終わった知らせを会話へ渡す口（agents の registerAgent が置く。走っているターンには途中送信で、空いていれば新しいターンで渡す） */
let shellEndHandler: ((prompt: string) => void) | undefined;

/** 裏のジョブの終わりの知らせを渡す先を決める（agents が呼ぶ） */
export function setShellEndHandler(fn: (prompt: string) => void): void {
  shellEndHandler = fn;
}

/** 会話のターンの始まり（agents が呼ぶ）。ブラウザーの設定を書き、デーモンを先に起こす。afterStop は停止の直後の回の利用者の発言 */
export async function beginComputerTurn(turnId: string, signal: AbortSignal, afterStop?: string) {
  current = { turnId, sessionId: SESSION, title: 'Albireo', signal };
  stopResume = afterStop ? createStopResumeGuard(locale(), afterStop) : undefined;
  asks?.turnChanged(true);
  holdStopKey();
  elements?.reset();
  shellEnv = await browser?.environment().catch(error => { console.warn('[browser]', error); return null; }) ?? null;
  if (current?.turnId === turnId) shellBridge?.warmPowerShell({ cwd: workDir(), env: shellEnv, signal });
  browser?.watchProfile();
}

/** 停止の直後の見張りに、道具の呼び出しを確かめさせる（agents の道具の実行層と server.ts の before が同じものを使う） */
export const checkStopResumeGuard = (name: string): string | undefined => stopResume?.check(name);

/** 会話のターンの終わり（agents が呼ぶ）。Pleiad と同じく、使わなかったブラウザーの置き場を片付ける（Windows で先に起こしたデーモンは次の回のため残す。browser.ts の settle） */
export function endComputerTurn(turnId: string) {
  host?.endTurn(turnId);
  if (current?.turnId === turnId) {
    shellBridge?.stopStandby();
    current = undefined;
    stopResume = undefined;
    asks?.turnChanged(false);
    releaseStopKey();
  }
  browser?.unwatchProfile();
  void browser?.settle(() => Boolean(current));
}

/** エージェントのシェルに足す環境（agent-browser の接続先と PATH）。ターンの初めに作る */
export const computerShellEnv = () => shellEnv;

/** 声の「終わった」「できた」（と英語の done など）。文の終わりの句読点は見ない */
const DONE_WORDS = /^(?:終わった|終わりました|できた|できました|done|finished|i'?m done)[。.!！\s]*$/i;
/**
 * ロボットの確認を頼んでいる間に声で「終わった」と言われたら、［終わった］と同じに受ける（04-4）。受けたら true。
 * 頼みが開いていない間は受けない（ほかの場面の会話を取り違えない）
 */
export function answerHandoffByVoice(text: string): boolean {
  if (asks?.current()?.kind !== 'handoff' || !DONE_WORDS.test(text.trim())) return false;
  void asks.answer({ kind: 'handoff' });
  return true;
}

/** MCP の口（Claude Code の mcpServers などに渡す） */
export async function computerMcp() {
  if (!server) throw new Error('computer.unavailable');
  return server.endpoint();
}

/** system prompt に足す、道具の使い方（Pleiad の pleiad_computer・シェル・ブラウザーの指示と、Albireo の要素の道具の案内） */
export function computerGuide(): string {
  const lc = locale();
  return [
    lc === 'en'
      ? 'Albireo\'s main job is to operate the screen for the user. Use the provided PC-operation tools for actions inside apps (clicking, dragging, typing, and menus). Use the shell for work that does not need to be shown on screen, such as reading and writing files or looking up information. Do not move the mouse or keys from the shell: the PC-operation tools scale coordinates from the reduced screenshot to real pixels before acting, but the shell does not, so positions shift.'
      : 'Albireo の主な仕事は、人の代わりに画面を操作すること。アプリの中の操作（クリック・ドラッグ・文字の入力・メニュー）は、用意した PC 操作の道具で行う。シェルは、画面に見せなくてよい処理（ファイルの読み書き・情報を調べるなど）に使う。シェルからマウスやキーを動かさない。PC 操作の道具は画面写しの縮めた座標を実寸に直して押すが、シェルは直さないので押す位置がずれる。',
    computerInstructions(lc, undefined, process.platform),
    agentT(lc, 'shell.instructions'),
    powershellGuide(lc),
    lc === 'en'
      ? 'For tables and formatted content in documents, paste HTML with computer_paste. Do not type tab-separated text or Markdown or use menus to convert pasted text into a table.'
      : '表や書式のある中身を文書に入れるときは computer_paste で HTML を貼る。タブ区切りや Markdown の文字で打ち込まない。貼った後に表へ直すためのメニュー操作をしない。',
    lc === 'en'
      ? 'If a desktop image is attached to the request or PC action result, use the latest one. Only call screenshot if the image is missing or insufficient, specifying the target display if needed. Locate controls with computer_windows and computer_elements and use computer_click or computer_type by number. If empty, use image coordinates. Negative desktop bounds are valid. Use open_application for apps. To bring an existing Albireo preview forward, call content_open with its id only (content_list if unknown).'
      : '依頼や PC 操作の結果に画面が添えられていれば、その最新の画面を見て判断する。画像がないか情報が足りないときだけ screenshot を撮る。必要なら対象の窓がある display を指定する。computer_windows と computer_elements で要素を探し、computer_click・computer_type で番号を指定する。要素が空なら画像の座標を使う。上や左の画面では窓の座標が負でも正常。アプリを開くには open_application を使う。Albireo のプレビューを前に出すには content_open に id だけを渡す（不明なら content_list）。',
    lc === 'en'
      ? 'Start with what is on screen. Do not search or read unrelated files or folders.'
      : 'まず画面に見えているものから始める。頼みと関係のないファイルやフォルダーは探さず、読まない。',
    lc === 'en'
      ? 'The saved file cannot show unsaved changes in an open app, so check the screen or inspect the app with computer_elements and avoid repeating the same check when the result stays the same.'
      : '開いているアプリの未保存の変更は保存済みのファイルを読んでも分からないので、画面かアプリの要素（computer_elements）で確かめ、結果が変わらない確認を繰り返さない。',
    lc === 'en'
      ? 'Only if an unrequested action could lose work or cannot be undone, ask in your reply with [[tone:ask]] and wait for an answer first. Examples include closing an app or window with unsaved changes, forcing a process to quit, choosing “Don’t Save”, saving over an existing file, or deleting or overwriting files. Proceed without asking for the action itself if requested.'
      : '頼まれていない操作で、人の作業が失われるおそれがあるか、取り消せない場合だけ、先に返事で [[tone:ask]] を付けて聞き、答えを待つ。例は未保存の変更があるアプリや窓を閉じる、プロセスを強制終了する、「保存しない」を選ぶ、上書き保存する、ファイルを削除・上書きすること。頼まれた操作そのものは聞かずに進める。',
    lc === 'en'
      ? 'Before reporting completion, verify the outcome on the post-action screen. After typing or editing a document, check the exact text in a screenshot taken after the last edit. Confirm the save status before saying it was saved. If you cannot verify the result, say “I haven’t verified it yet”. Dismiss inline suggestions with Esc. Never use Backspace to dismiss them.'
      : '完了を報告する前に、操作後の画面で結果を確かめる。文書の入力・修正後は、最後の編集後に撮った画面で文字が意図どおりかを照合する。保存したと伝える前に保存状態も確認する。確かめられなければ「まだ確かめていない」と伝える。入力候補を閉じるには Esc を使う。候補を消すために Backspace は使わない。',
    lc === 'en'
      ? 'Group only actions you can decide in advance. If the next action depends on the screen or output, stop and inspect it first. For a straight drag use left_click_drag with start_coordinate and coordinate in one call. For a drag through multiple points, pass them in order as path. PC action results include the screen after the action. computer_batch returns the screen after the last action. For an immediate desktop check after a shell command, use run with screenshot=true.'
      : '事前に決められる動作だけをまとめる。途中の画面や出力で次の操作が変わるなら、そこで止めて確認する。直線のドラッグは left_click_drag に start_coordinate と coordinate を指定して一度で行う。経由点があるドラッグは、通る点を順に path に指定する。PC 操作の結果には操作後の画面が添えられる。computer_batch では最後の動作の後の画面が届く。シェルの直後にデスクトップを見るなら run に screenshot=true を付ける。',
    // 画面の一時ホワイトボード（screen_annotate・screen_clear）
    lc === 'en'
      ? 'To show the person where something is on their screen, use screen_annotate (8 colors; pencil, rect, circle, arrow, underline, comment; coordinates are 0-1 fractions of the screen or pixels of the last screenshot). Use mode "point" to briefly point with the cursor. Marks persist separately on each display. Use screen_clear to clear all displays when done. If the person draws on the screen, the picture is attached to their next message.'
      : '人の画面の場所を示して説明するときは screen_annotate で画面に書く（8 色。pencil・rect・circle・arrow・underline・comment。座標は画面の割合 0〜1 か、直前の screenshot の画像の画素）。一瞬指すだけなら mode: point。印は画面ごとに残る。済んだら screen_clear で全画面の印を消す。人が画面に描き足したときは、その絵が次の発話・送信に添えられる。',
    browser?.instruction(shellEnv ?? {}) ?? null,
    asks?.guide() ?? null,
  ].filter(Boolean).join('\n');
}

/** 札の文の長さの上限（AI が長い title を付けても札と知らせを膨らませない。札は 1 行で … で切る） */
const TITLE_MAX = 200;
const AGENT_BROWSER = /^\s*(?:["']?[^\s"']*[\/])?agent-browser(?:\.exe)?["']?(?:\s|$)/i;
const text = (value: unknown) => (typeof value === 'string' ? value.trim().slice(0, TITLE_MAX) : '') || undefined;

/**
 * 道具の名前と引数から、作業中の札の場所と文を決める（承認済み 2026-12-17 の 01-activity）。
 * - シェルの run・start：コマンドが agent-browser で始まれば裏のブラウザー、ほかはアプリ。文は title
 * - シェルの output・stop：元のジョブの場所と title（ブリッジがジョブごとに覚えている）
 * - title の無い道具（close_browser_window・list_downloads・シェルの list）：title を返さない（札の文を替えない）
 * - ほかの PC 操作・要素の道具：アプリ。computer_batch はまとめの title
 */
export function toolActivity(name: string, args: Record<string, unknown> = {}): { where: Exclude<OperatingWhere, null>; title?: string } {
  if (name === 'run' || name === 'start') {
    return { where: AGENT_BROWSER.test(String(args.command ?? '')) ? 'browser' : 'app', title: text(args.title) };
  }
  if (name === 'output' || name === 'stop') {
    const job = shellBridge?.job(SESSION, String(args.jobId ?? ''));
    return { where: AGENT_BROWSER.test(String(job?.command ?? '')) ? 'browser' : 'app', title: text(job?.title) };
  }
  if (name === 'list') return { where: 'app' };
  // ログインと人への頼みは、title が無くても札を替える（03-login・04-captcha の決まり。文は辞書の決まった文言）
  if (name === 'fill_secret') return { where: 'login' };
  if (name === 'request_login') return { where: 'loginWait' };
  if (name === 'hand_to_user') return { where: 'handoff' };
  if (['close_browser_window', 'list_downloads'].includes(name)) return { where: 'browser' };
  return { where: 'app', title: text(args.title) };
}

/** MCP の結果を Albireo の道具の結果（parts）にする */
function toResult(r: McpResult): ToolResult {
  return {
    parts: r.content.map(c => c.type === 'image'
      ? { type: 'image' as const, mime: c.mimeType, base64: c.data }
      : { type: 'text' as const, text: c.text }),
    ...(r.isError ? { isError: true } : {}),
  };
}

export async function captureScreen(signal: AbortSignal) {
  if (!server || !current || current.signal.aborted || signal.aborted || getAppState().off) return;
  const turn = current;
  const result = await server.captureScreen();
  if (!result.isError && turn === current && !signal.aborted && !turn.signal.aborted) return toResult(result);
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
let asks: Asks | undefined;
let keyboardWindowTarget: KeyboardWindowTarget | null = null;
/** 要素で直接操作した窓を、Pleiad 写しのキー操作の送り先として結ぶ（server は後で作るので遅れて渡す） */
function publishKeyboardWindowTarget(target: KeyboardWindowTarget | null) {
  keyboardWindowTarget = target;
  server?.setKeyboardWindowTarget(target);
}

export function registerComputer(): void {
  host = createComputerHost({ current: () => current, onEscape: () => stopAll('escape') });
  const made = host;
  const overlay = new Overlay({ lastShot: () => made.lastShot(), foreground: () => made.foreground() });
  overlay.register();
  elements = elementTools(overlay, () => host?.driver.state()?.displays ?? [], publishKeyboardWindowTarget,
    async (text, title, signal) => {
      if (!server) throw new Error('computer.unavailable');
      return toResult(await server.call('key', { text, title }, signal));
    });
  // 画面の書き込みは入力を送らないので、人の手の見張りを休めない（ownWork で包まない）
  const local = elements.tools;
  // registerComputer の直後に作られる主窓だけを対象にする。
  if (host.focus) setImmediate(() => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) host?.focus?.watch(win);
  });
  const boardTools = screenTools(overlay);
  setScreenPointer((index) => overlay.focusAi(index));
  if (process.env['ALBIREO_E2E_CONTENT'] || process.env['ALBIREO_E2E_OVERLAY']) {
    (globalThis as Record<string, unknown>)['__albireoOverlay'] = {
      annotate: (args: Record<string, unknown>) => overlay.annotate(args),
      clear: () => overlay.clearAi(),
      state: () => overlay.state(),
      focus: (index: number | null) => overlay.focusAi(index),
    };
  }
  browser = createBrowser({ userData: app.getPath('userData'), locale });
  asks = createAsks({ browser: () => browser, locale, session: SESSION, live: () => Boolean(current) });
  const asking = asks;
  // Pleiad の pleiad_shell（core/shell-bridge.mjs）をそのまま使う。承認は MODE の autonomy: 'never' で常に通る（askPermission は呼ばれない）
  shellBridge = (createShellBridge as Any)({
    askPermission: async () => ({ allow: true }),
    onJobEnd(sessionId: string, job: Any, tail: string) {
      // Pleiad の core/server.mjs の onJobEnd と同じ: start（裏へ移った run を含む）が、道具・会話・ターンの都合で止められずに終わったときだけ知らせる
      if (job.kind !== 'start' || ['agent', 'session', 'turn'].includes(job.stoppedBy)) return;
      // output(waitMs) の戻りで終わりを受け取った呼び出しに知らせを重ねない（Pleiad は 1 回分のイベントループを置いて endReceived を見る）
      setTimeout(() => {
        if (!shellBridge || shellBridge.job(sessionId, job.jobId)?.endReceived) return;
        const lng = locale();
        const status = job.timedOut ? agentT(lng, 'shell.statusTimedOut')
          : job.stopped && job.stoppedBy === 'human' ? agentT(lng, 'shell.statusStoppedByHuman')
          : job.stopped ? agentT(lng, 'shell.statusStopped')
          : agentT(lng, 'shell.statusExit', { code: job.exitCode ?? '?' });
        const prompt = agentT(lng, 'shell.jobDone', {
          jobId: job.jobId, command: redactForPeer(job.command, 200), status,
          tail: redactForPeer(String(tail ?? '').slice(-2000), 2000) || agentT(lng, 'shell.noOutput'),
        });
        shellEndHandler?.(prompt);
      }, 0);
    },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Pleiad の JS の部品の境目
  const browserBridge = (createBrowserBridge as any)({
    // hand_to_user はロボットの確認だけを人に渡す（asks.ts。台帳は Pleiad の core/chrome/handoff.mjs の核の写し）
    handoffs: asking.handoffs,
    closeWindow: () => browser!.closeWindow(),
    fillSecret: (sessionId: string, args: { item: string; field: 'username' | 'password'; selector: string | null }) => browser!.fillSecret(sessionId, args),
  });
  browserBridge.useDownloads(browser.downloads);
  server = createComputerServer({
    computerBridge: host.bridge, browserBridge,
    // シェル（pleiad_shell）と要素の道具が送る Esc で Pleiad の Esc が働かないよう、走っている間は外す（人の手の見張りは休めない）
    shellBridge: { open: (...args: Any[]) => shellBridge.open(...args), handle: (req: Any, res: Any) => host!.ownWork(() => shellBridge.handle(req, res)) },
    local: () => [...local.map((tool): LocalTool => ({ ...tool, run: (args, signal) => host!.ownWork(() => tool.run(args, signal)) })), ...boardTools, ...asking.tools],
    locale,
    owner: async () => {
      if (!current) throw new Error('この呼び出しがどの会話のターンにも結び付きません。');
      // シェルの作業フォルダーは AI の今の作業場所。env は agent-browser の接続先と PATH
      return { ...current, mode: MODE, ancestors: [], agent: AGENT, cwd: workDir(), env: { ...(shellEnv ?? {}) } };
    },
    before(name, args) {
      if (getAppState().off) return 'Albireo is off. Tools are not available.';
      // スクロールすると画面の中身が動き、AI の印の場所がずれるので、その画面の印を消す（外のスクロールに印を追わせはしない）
      if (scrolls(name, args)) overlay.clearAiTarget();
      if (!current) return undefined;
      const held = checkStopResumeGuard(name);
      if (held) return held;
      asking.beforeTool(name);
      setAppState({ state: 'operating', ...toolActivity(name, args) });
      return undefined;
    },
  });
  server.setKeyboardWindowTarget(keyboardWindowTarget);

  const stop = () => {
    asking.stop();
    host?.stopAll();
    overlay.clear();
  };
  registerStopHandler('computer', stop);
  // 星・キャラと停止キーはここで同じ停止処理に合流する。
  handle('computer:stop', source => stopAll(source || 'button'));
  handle('computer:answer', req => asking.answer(req));
  // Pleiad のアプリ終了（core/server.mjs の stopHeldChildren）と同じく、裏のシェルのジョブを止め終えてから終わる。
  // 止める子（taskkill）が動く前にアプリが消えると子が残るので、終了を一度止めて待つ。待つ上限は Pleiad の 2500ms と同じ
  installQuitWait(app, 'before-quit', () => {
    try {
      stop();
      releaseStopKey();
      elements?.close();
      overlay.dispose();
      browser?.dispose();
      server?.close();
      host?.dispose();
      // agent-browser のデーモンと Chrome は Pleiad も終了では止めない（使った会話のものは次の起動のため残し、使われなければ自分で終わる）
      if (shellBridge) return Promise.resolve(shellBridge.closeAll()).catch(() => {});
    } catch {
      // 片付けに失敗しても終了は止めない（止めたままアプリが残ると、声の窓が無いまま動き続ける）
    }
  }, QUIT_STOP_WAIT_MS);
}
