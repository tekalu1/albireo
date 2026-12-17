// Albireo にしか無い道具: マウスを動かさずに、アプリのボタンや入力欄を直接押す・入れる（Windows は UI Automation、Mac は AX）。
// 2026-12-17 に決めたとおり、マウスより速く確かなので既定にする。Pleiad の道具（screenshot・left_click など）と並べて出し、
// 要素で押せないときだけ画面写しと座標を使うよう説明で案内する。
// ほかに、組み込みのシェルを持たない経路（Fireworks 直結）のためのシェルの道具 run を 1 つだけ持つ（Pleiad の pleiad_shell の run と同じ引数）。
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { helperEnvironment } from './env';
import { Apps, list } from './operations';
import type { Overlay } from './overlay';
import { windowsDesktop } from './platform/win32';
import { mac } from './platform/darwin';

export interface LocalTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run(input: Record<string, unknown>, signal: AbortSignal): Promise<string>;
}

const int = (description: string) => ({ type: 'integer', minimum: 1, description });
const schema = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: 'object', properties, required, additionalProperties: false });

function positive(value: unknown, name: string) {
  if (!Number.isInteger(value) || (value as number) < 1) throw new Error(`computer.args: ${name}`);
  return value as number;
}

export function elementTools(overlay: Overlay): { tools: LocalTool[]; reset(): void; close(): void } {
  const desktop = process.platform === 'win32' ? windowsDesktop : mac;
  const apps = new Apps(desktop);
  const tools: LocalTool[] = [{
    name: 'computer_windows',
    description: 'デスクトップアプリの窓の一覧（窓番号・題・アプリ）。アプリを操作するときは最初にこれを呼び、computer_elements で要素を取る。' +
      'Web のページはここに出ない（シェルの agent-browser を使う）。',
    inputSchema: schema({}),
    run: async () => JSON.stringify(apps.windows()),
  }, {
    name: 'computer_elements',
    description: '窓を前面に出さず、マウスも使わずに直接押せる・入れられる要素の一覧（番号・役割・名前・click・fill）を返す。' +
      'ボタンや入力欄はまずこれで探し、computer_click・computer_type で番号を指定して操作する（マウスより速く確か）。' +
      '要素が取れない・目的の要素が無いときだけ screenshot と left_click などの座標の道具を使う。',
    inputSchema: schema({ window: int('computer_windows の窓番号') }, ['window']),
    run: async (q, signal) => JSON.stringify(list(await apps.elements(positive(q.window, 'window'), signal))),
  }, {
    name: 'computer_click',
    description: 'アプリのボタン・メニュー・タブなどを、直前の computer_elements の番号 n で直接押す（マウスは動かさない）。' +
      'メニューを開いたときは項目の一覧も返す。',
    inputSchema: schema({ window: int('computer_windows の窓番号'), n: int('直前の computer_elements の要素番号') }, ['window', 'n']),
    run: (q, signal) => apps.act(positive(q.window, 'window'), positive(q.n, 'n'), signal, overlay.appMark),
  }, {
    name: 'computer_type',
    description: 'アプリの入力欄を computer_elements の番号 n で選んで文字を入れ、読み戻して照合する（キーボードもマウスも使わない）。' +
      'text には新しく入れる文字列だけを渡す。選択やクリックは要らない。',
    inputSchema: schema({
      window: int('computer_windows の窓番号'),
      n: int('直前の computer_elements の要素番号'),
      text: { type: 'string', maxLength: 100000 },
      mode: { type: 'string', enum: ['append', 'newLine', 'replace'],
        description: '続きに足すなら append、改行して足すなら newLine、全文を置き換えるなら replace。文書の既定は append。' },
    }, ['window', 'n', 'text']),
    run: (q, signal) => {
      if (typeof q.text !== 'string') throw new Error('computer.args: text');
      const mode = q.mode === 'newLine' || q.mode === 'replace' ? q.mode : 'append';
      return apps.act(positive(q.window, 'window'), positive(q.n, 'n'), signal, overlay.appMark, q.text, mode);
    },
  }];
  return { tools, reset: () => apps.reset(), close: () => desktop.close() };
}

// run が終わりを待つ時間の既定と最大。Pleiad の core/shell-bridge.mjs の RUN_WAIT_MS・RUN_WAIT_MAX_MS と同じ。
const RUN_WAIT_MS = 30_000;
const RUN_WAIT_MAX_MS = 240_000;
// シェルが終わった（exit）後、出力の口が閉じる（close）のを待つ猶予。過ぎたら、口を握ったまま残ったプロセス（agent-browser のデーモンなど）を
// 待たずに返す（leftover）。Pleiad の core/process.mjs の runShell の exitCloseGraceMs と同じ。
const EXIT_CLOSE_GRACE_MS = 2_000;
const OUTPUT_MAX = 30_000;

/** 使うシェル。Windows の既定は PowerShell（Albireo の利用者の PC に Git Bash があるとは限らない） */
function shellCommand(choice: unknown, command: string): [string, string[]] {
  if (process.platform !== 'win32') return [process.env.SHELL || '/bin/zsh', ['-lc', command]];
  const root = process.env.SystemRoot ?? 'C:\\Windows';
  if (choice === 'cmd') return [join(root, 'System32', 'cmd.exe'), ['/d', '/s', '/c', command]];
  const script = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Text.Encoding]::UTF8; ' + command;
  return [join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]];
}

/** シェルの道具（Pleiad の pleiad_shell の run と同じ引数。裏のジョブは持たず、待つ上限で止める） */
export function shellTool(env: () => NodeJS.ProcessEnv): LocalTool {
  return {
    name: 'run',
    description: 'この PC でシェルのコマンドを走らせ、終了コード・標準出力・標準エラーを返す（承認は不要）。Windows の既定は PowerShell。' +
      'ファイルの読み書き・検索、情報の取得、ブラウザーの agent-browser に使う。アプリの起動は open_application を使う。' +
      `終わるまで既定 ${RUN_WAIT_MS / 1000} 秒待ち、timeoutMs（最大 ${RUN_WAIT_MAX_MS}）を過ぎたら止める。`,
    inputSchema: schema({
      command: { type: 'string', description: '走らせるコマンド。' },
      cwd: { type: 'string', description: '作業フォルダー（既定は利用者のホーム）。' },
      shell: { type: 'string', enum: ['default', 'powershell', 'cmd'], description: '使うシェル。default は Windows では PowerShell、ほかの OS は $SHELL。' },
      timeoutMs: { type: 'integer', description: `終わるまで待つ時間（ミリ秒。既定 ${RUN_WAIT_MS}・最大 ${RUN_WAIT_MAX_MS}）。過ぎたら止める。` },
    }, ['command']),
    run: (q, signal) => new Promise<string>((resolve, reject) => {
      if (typeof q.command !== 'string' || !q.command.trim()) { reject(new Error('computer.args: command')); return; }
      const wait = Math.min(Number.isInteger(q.timeoutMs) && (q.timeoutMs as number) > 0 ? q.timeoutMs as number : RUN_WAIT_MS, RUN_WAIT_MAX_MS);
      const [file, args] = shellCommand(q.shell, q.command);
      const child = spawn(file, args, {
        cwd: typeof q.cwd === 'string' && q.cwd ? q.cwd : homedir(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...helperEnvironment(), PATHEXT: process.env.PATHEXT, ...env() },
      });
      let out = '', err = '', timedOut = false;
      child.stdout.setEncoding('utf8').on('data', (d: string) => { if (out.length < OUTPUT_MAX) out += d; });
      child.stderr.setEncoding('utf8').on('data', (d: string) => { if (err.length < OUTPUT_MAX) err += d; });
      const stop = () => { if (!child.killed) child.kill(); };
      const timer = setTimeout(() => { timedOut = true; stop(); }, wait);
      signal.addEventListener('abort', stop, { once: true });
      let done = false;
      let grace: NodeJS.Timeout | undefined;
      const finish = (code: number | null, leftover: boolean) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearTimeout(grace);
        signal.removeEventListener('abort', stop);
        child.stdout.destroy(); child.stderr.destroy();
        resolve(JSON.stringify({ exitCode: code, ...(timedOut && { timedOut: true }), ...(leftover && { leftover: true }),
          stdout: out.slice(0, OUTPUT_MAX), stderr: err.slice(0, OUTPUT_MAX) }));
      };
      child.on('close', code => finish(code, false));
      // agent-browser のデーモンが出力の口を握ったまま残っても、シェルが終われば猶予の後に戻る
      child.on('exit', code => { grace = setTimeout(() => finish(code, true), EXIT_CLOSE_GRACE_MS); });
      child.on('error', () => { clearTimeout(timer); reject(new Error('computer.shell')); });
    }),
  };
}
