// Albireo にしか無い道具: マウスを動かさずに、アプリのボタンや入力欄を直接押す・入れる（Windows は UI Automation、Mac は AX）。
// 撮影後に要素で操作できる場合は座標を使わずに済む。
// シェルの道具（run・start・output・stop・list）は Pleiad の shell-bridge を server.ts から呼ぶ。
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
/**
 * 引数の形。Pleiad の PC 操作の道具（core/computer-use/tools.mjs）と同じく title を必須にし、作業中の札に出す（承認済み 2026-12-17 の 01-activity）。
 * 説明は付けない（同じ内容は computer.instructions の末尾にある）
 */
const schema = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: 'object', properties: { title: { type: 'string' }, ...properties }, required: ['title', ...required], additionalProperties: false });

function positive(value: unknown, name: string) {
  if (!Number.isInteger(value) || (value as number) < 1) throw new Error(`computer.args: ${name}`);
  return value as number;
}

export function elementTools(overlay: Overlay, displays: () => Parameters<Apps['windows']>[0] = () => []): { tools: LocalTool[]; reset(): void; close(): void } {
  const desktop = process.platform === 'win32' ? windowsDesktop : mac;
  const apps = new Apps(desktop);
  const tools: LocalTool[] = [{
    name: 'computer_windows',
    description: 'デスクトップアプリの窓の一覧（窓番号・題・アプリ）。窓番号を指定して computer_focus_window で前面化・最大化し、computer_elements で要素を取る。Windows の rect は仮想デスクトップの物理画素（負も有効）。display は撮影する画面番号。' +
      'Web のページはここに出ない（シェルの agent-browser を使う）。',
    inputSchema: schema({}),
    run: async () => JSON.stringify(apps.windows(displays())),
  }, {
    name: 'computer_focus_window',
    description: 'computer_windows の窓番号を指定して前面に出す。最大化する場合は maximize=true。操作後は screenshot で確認し、要素番号を取り直す。',
    inputSchema: schema({ window: int('computer_windows の窓番号'), maximize: { type: 'boolean' } }, ['window']),
    run: (q, signal) => apps.focus(positive(q.window, 'window'), q.maximize === true, signal),
  }, {
    name: 'computer_elements',
    description: '一覧は背面でも取得可能。背面なら操作前に computer_focus_window で対象を前面に出す。窓やタブが変わったら computer_windows から取り直す。直接操作できる要素の一覧（番号・役割・名前・click・fill）を返す。' +
      'ボタンや入力欄はまずこれで探し、computer_click・computer_type で番号を指定して操作する（マウスより速く確か）。' +
      '要素が取れない・目的の要素が無いときは対象画面の screenshot と left_click などの座標の道具を使う。',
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
