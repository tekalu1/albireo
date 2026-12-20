// コンテンツの窓（AI が出して説明する）。持ち主：単位 E。
// 道具 content_open / content_close / content_list / content_draw を registerTool で登録する（@shared/content の CONTENT_TOOLS）。
// 窓の見た目・動き・操作（タブ・ピン・コメント・書き込み・送り方）は Pleiad のプレビューの写し（src/pleiad/）。ここは AI が見せる入口だけで、
// Pleiad につなぐ所は ./pleiad-host.ts にまとめてある。
import { readFile, stat } from 'node:fs/promises';
import { basename, dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARK_COLORS, MARK_SHAPES, type ContentDrawMode, type ContentKind, type ContentMark, type ContentStep, type ContentTable, type ContentWindowState } from '@shared/content';
import type { ToolResult } from '@shared/tools';
import { handle, sendTo } from '../ipc/handle';
import { loadSettings } from '../store/settings';
import { registerTool } from '../tools/registry';
import { toolFailure, toolResultText } from '../tools/result';
import { getMainWindow } from '../windows/main-window';
import { loadContentImage } from './image';
import { embedsExternalPage, externalPage } from './external';
import { applyDraw, normalizeMarks, normalizeStep } from './marks';
import { noteContentAnnotated, setContentPointer } from '../pointer-sync';
import { addShown, allShown, closeTab, focusContent, forgetShown, getShown, onReread, onTabsChange, openTabs, peekSend, pointContent, pushMarks, registerPleiadHost, sentDir, showTab, windowsSummary, type Shown } from './pleiad-host';

let seq = 0;
const FILE_MAX = 8 * 1024 * 1024;

const list = (): ContentWindowState[] => {
  const tabs = openTabs();
  return allShown().filter((s) => tabs.has(s.id)).sort((a, b) => a.openedAt - b.openedAt)
    .map((s) => ({ id: s.id, kind: s.kind, title: s.title || s.name, pinned: tabs.get(s.id)!.pinned, openedAt: s.openedAt,
      ...(s.step ? { step: s.step } : {}), ...(s.focus ? { focus: s.focus } : {}) }));
};

/** 星（A のメインの窓）に、窓が出た・戻ったことを知らせる（星がふくらみ、窓のほうを見る） */
let lastCount = 0;
function starFx(): void {
  const left = list().length;
  const m = getMainWindow();
  if (left !== lastCount && m && !m.isDestroyed()) sendTo(m, 'win:contentFx', { kind: left > lastCount ? 'emerge' : 'retract', left });
  lastCount = left;
}

// ---------- 道具の中身（試験からも呼ぶ） ----------
export interface OpenInput {
  url?: string;
  id?: string;
  kind?: ContentKind;
  title?: string;
  image?: string;
  /** どの種類の窓にも描ける AI の印（画像は絵に描き込み、ほかはページの AI の層に描く） */
  marks?: ContentMark[];
  /** ステップ解説の進み具合 */
  step?: ContentStep | null;
  table?: ContentTable;
  markdown?: string;
  html?: string;
  file?: string;
}

/** 表を CSV にする（Pleiad のプレビューは表を CSV の種類で見せる） */
function tableCsv(t: ContentTable, en: boolean): string {
  const cell = (v: string | number) => { const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = t.rows.map((r) => r.map((v) => (typeof v === 'number' ? v : String(v))));
  if (t.sum) rows.push(t.columns.map((_, i) => (i === 0 ? (en ? 'Total' : '合計') : rows.every((r) => typeof r[i] === 'number') ? rows.reduce((a, r) => a + (r[i] as number), 0) : '')));
  return [t.columns, ...rows].map((r) => r.map(cell).join(',')).join('\n');
}

const TEXT_EXT = /\.(md|markdown|html?|csv|tsv|txt|json|ya?ml|toml|xml|log|diff|patch|mmd|mermaid|[cm]?[jt]sx?|py|rb|go|rs|java|kt|cs|cpp|c|h|hpp|sh|ps1|bat|css|scss|sql|ini|cfg)$/i;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp)$/i;
async function fileContent(path: string): Promise<Omit<Shown, 'id' | 'n' | 'openedAt' | 'title' | 'kind'>> {
  const name = basename(path);
  const ext = extname(name).toLowerCase();
  if (IMAGE_EXT.test(name)) { const img = await loadContentImage(path); return { name, coarse: 'image', what: 'image', bytes: img.bytes, mime: img.mime, w: img.w, h: img.h }; }
  if ((await stat(path)).size > FILE_MAX) throw new Error('ファイルが大きすぎます（8 MB まで）');
  if (ext === '.pdf') return { name, coarse: 'pdf', what: 'doc', bytes: await readFile(path), mime: 'application/pdf' };
  if (!TEXT_EXT.test(name)) return { name, coarse: 'unsupported', what: 'doc' };
  const text = await readFile(path, 'utf8');
  if (ext === '.md' || ext === '.markdown') return { name, coarse: 'markdown', what: 'doc', text };
  if (ext === '.html' || ext === '.htm') return { name, coarse: 'html', what: 'html', text };
  if (ext === '.csv' || ext === '.tsv') return { name, coarse: 'table', what: 'doc', text, delimiter: ext === '.tsv' ? '\t' : ',' };
  return { name, coarse: 'text', what: 'code', text };
}

/** 画像の指定（パス・file: の URL・http(s)・data:）のうち、PC のファイルのものはそのパス。変化を見張る対象になる */
function localFile(src: string): string | undefined {
  const s = src.trim();
  if (/^(data|https?):/i.test(s)) return undefined;
  return resolve(s.startsWith('file:') ? fileURLToPath(s) : s);
}
/** 見張っているファイルが変わったときの読み直し（pleiad-host.ts の pageChanged から）。AI の印は残す */
async function rereadShown(s: Shown): Promise<Partial<Shown>> {
  if (!s.file) return {};
  if (s.kind === 'file') return fileContent(s.file);
  const img = await loadContentImage(s.file);
  return { bytes: img.bytes, mime: img.mime, w: img.w, h: img.h };
}

export async function openContent(input: OpenInput): Promise<ToolResult> {
  if (input.id !== undefined) {
    const result = focusContent(input.id);
    if (result === 'missing') return toolFailure('開いているタブが見つかりません。content_list で id を確認してください。');
    return result === 'focused' ? '指定したタブと窓を前に出しました。' : 'タブを選択し、入力先を変えずに窓を前に出すよう要求しました。Alt+Tab などで入力先を切り替えないでください。';
  }
  const kind: ContentKind = input.kind ?? (input.file ? 'file' : input.table ? 'table' : input.html !== undefined ? 'html' : input.image ? 'explain' : 'markdown');
  if (input.url || (kind === 'file' && /^\s*https?:\/\//i.test(input.file ?? ''))) return externalPage;
  const id = `c${++seq}`;
  let title = String(input.title ?? '').slice(0, 120);
  const en = kind === 'table' && loadSettings().lang === 'en';
  if (kind === 'table' && (!title.trim() || (en && /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(title)))) {
    title = en ? 'Table' : '表';
  }
  let body: Omit<Shown, 'id' | 'n' | 'openedAt' | 'title' | 'kind'>;
  try {
    if (kind === 'explain' || kind === 'annotate') {
      if (!input.image) return toolFailure(`${kind} の窓には image（画像のパス・URL・data: の URL）が要ります。`);
      const img = await loadContentImage(input.image);
      body = { name: img.name, coarse: 'image', what: 'image', bytes: img.bytes, mime: img.mime, w: img.w, h: img.h, file: localFile(input.image) };
    } else if (kind === 'table') {
      if (!input.table?.columns?.length) return toolFailure('table の窓には table.columns と table.rows が要ります。');
      body = { name: `${title || 'table'}.csv`, coarse: 'table', what: 'doc', text: tableCsv(input.table, en), delimiter: ',' };
    } else if (kind === 'html') {
      body = { name: `${title || 'page'}.html`, coarse: 'html', what: 'html', text: String(input.html ?? '') };
    } else if (kind === 'file') {
      if (!input.file) return toolFailure('file の窓には file（PC のファイルのパス）が要ります。');
      body = { ...(await fileContent(input.file)), file: resolve(input.file) };
    } else {
      body = { name: `${title || 'document'}.md`, coarse: 'markdown', what: 'doc', text: String(input.markdown ?? '') };
    }
  } catch (e) {
    return toolFailure(`窓を出せませんでした: ${(e as Error).message}`);
  }
  if (body.coarse === 'html' && body.text && (/^\s*(?:https?:)?\/\/[^\s<>]+\s*$/i.test(body.text) || embedsExternalPage(body.text))) return externalPage;
  const s = addShown({ id, kind, title, openedAt: Date.now(), ...body });
  // 最初の印とステップ（どの種類の窓でも。ページは api/content で受け、最初の印まで送る）
  const marks = normalizeMarks(input.marks);
  const step = normalizeStep(input.step);
  if (marks.length || step) applyDraw(s, marks, { mode: 'replace', step });
  if (!showTab(s)) { forgetShown(id); return toolFailure('窓を出せませんでした（主の窓がまだありません）。'); }
  starFx();
  const extra = [marks.length ? `印 ${marks.length} 個` : '', s.step ? `ステップ ${s.step.current} / ${s.step.total}` : ''].filter(Boolean).join('・');
  const dropped = Array.isArray(input.marks) && input.marks.length > marks.length ? `（置き場所の分からない印 ${input.marks.length - marks.length} 個は描きませんでした）` : '';
  return `窓にタブを出しました（id: ${id}・${kind}${extra ? `・${extra}` : ''}）。${dropped}`;
}

export async function closeContent(id?: string): Promise<ToolResult> {
  const tabs = openTabs();
  if (id && !tabs.has(id)) return toolFailure(`窓 ${id} はありません。content_list で出ているタブを確認してください。`);
  const close: string[] = [], keep: string[] = [];
  for (const [tid, { pinned }] of tabs) {
    if (id && tid !== id) continue;
    (pinned ? keep : close).push(tid);
  }
  for (const c of close) closeTab(c);
  starFx();
  const parts: string[] = [];
  if (close.length) parts.push(`${close.length} 枚を閉じました（${close.join('・')}）。`);
  if (keep.length) parts.push(`人がピンを付けた窓のタブ（${keep.join('・')}）は閉じません。閉じるのは人です。`);
  const text = parts.join('') || '閉じる窓はありません。';
  return id && keep.includes(id) ? toolFailure(text) : text;
}

/**
 * content_draw の id を窓に解く：そのまま → 「window c3」などから c\d+ → 出ているタブが 1 枚だけならそれ
 * → 出ている窓が 1 枚だけならその前のタブ（人が見ているタブ）
 */
export function resolveDrawId(raw: string | undefined): string {
  const id = String(raw ?? '').trim();
  const open = openTabs();
  if (open.has(id)) return id;
  const m = /\bc\d+\b/.exec(id)?.[0];
  if (m && open.has(m)) return m;
  const ids = [...open.keys()];
  if (ids.length === 1) return ids[0]!;
  const wins = windowsSummary();
  if (wins.length === 1) {
    const active = wins[0]!.tabs.find((t) => t.id === wins[0]!.active);
    const shownId = active && /[?&]path=(c\d+)/.exec(active.url)?.[1];
    if (shownId && open.has(shownId)) return shownId;
  }
  return id;
}

export interface DrawOptions {
  mode?: ContentDrawMode;
  scroll?: boolean;
  step?: ContentStep | null;
}

export function drawContent(rawId: string | undefined, rawMarks: unknown, opts: DrawOptions = {}): ToolResult {
  const en = loadSettings().lang === 'en';
  const id = resolveDrawId(rawId);
  const s = getShown(id);
  if (!s || !openTabs().has(id)) {
    const open = list().map((x) => `${x.id}（${x.kind}）`).join('・');
    if (en) return toolFailure(open ? `Tab not found. Choose an open tab by id: ${open}.` : 'No preview tabs are open.');
    return toolFailure(open ? `窓 ${rawId ?? ''} はありません。いま出ている窓: ${open}。id を指定してください。` : `窓 ${rawId ?? ''} はありません。いま出ている窓はありません。`);
  }
  const marks = normalizeMarks(rawMarks);
  const mode = (['replace', 'append', 'clear'] as const).find((v) => v === opts.mode) ?? 'append';
  const step = normalizeStep(opts.step);
  const drawn = applyDraw(s, marks, { mode, scroll: opts.scroll, step });
  // 次の [[point:N]] はこのタブの印を指す
  if (drawn > 0) noteContentAnnotated(id);
  // 画像は印を絵に描き込むので読み直させる（主の窓が BroadcastChannel でページへ伝える）。
  // ほかはページの AI の層へ直に届け、ページを作り直さない（スクロールの位置を保つ）。届かなかったページは読み直したときに受ける
  const m = getMainWindow();
  if (m && !m.isDestroyed()) sendTo(m, 'content:changed', { id });
  if (s.coarse !== 'image') pushMarks(s);
  showTab(s);
  const sent = Array.isArray(rawMarks) ? rawMarks.length : 0;
  if (en) {
    const parts = [`Only annotations were updated on tab ${id} (${s.title || s.name}, ${s.kind}). The preview content, including any table columns, is unchanged.`];
    parts.push(mode === 'clear' ? 'Cleared all AI marks.' : `${mode === 'replace' ? 'Removed the previous AI marks. ' : ''}Marks drawn: ${drawn} (total: ${s.marks?.length ?? 0}).`);
    if (sent > drawn && mode !== 'clear') parts.push(`Skipped ${sent - drawn} marks without a position (line, selector, targetText or x and y).`);
    if (s.step) parts.push(`Step ${s.step.current} / ${s.step.total}${s.step.title ? ` “${s.step.title}”` : ''}.`);
    if (s.focus) parts.push(`Current focus: ${s.focus}.`);
    return parts.join(' ');
  }
  const parts = [`窓 ${id}（${s.title || s.name}・${s.kind}）で操作したのは印（注釈）だけです。表の列など、プレビューの中身は変わっていません。`];
  parts.push(mode === 'clear' ? '印を全部消しました。' : `${mode === 'replace' ? '前の印を消して' : ''}印を ${drawn} 個描きました（いま ${s.marks?.length ?? 0} 個）。`);
  if (sent > drawn && mode !== 'clear') parts.push(`置き場所の分からない印 ${sent - drawn} 個は描きませんでした（line・selector・targetText か x・y が要ります）。`);
  if (s.step) parts.push(`ステップ ${s.step.current} / ${s.step.total}${s.step.title ? `「${s.step.title}」` : ''}。`);
  if (s.focus) parts.push(`いま指している所: ${s.focus}。`);
  return parts.join('');
}

export const listContent = (): ContentWindowState[] => list();

// ---------- 道具の登録 ----------
const MARK_SCHEMA = {
  type: 'object',
  properties: {
    shape: { type: 'string', enum: [...MARK_SHAPES], description: 'circle・rect＝囲む（targetText なら、その語句を含む段落・行・節の塊ごと囲む） / underline＝下線 / arrow・line＝指す / pencil＝えんぴつの線（points） / comment＝説明の札だけ / point＝線を描かず、話しながら指す先だけ' },
    color: { type: 'string', enum: [...MARK_COLORS], description: '色（既定 red）。ink は文字の色' },
    line: { type: 'number', description: 'コード・テキストの行（1 始まり）。表は CSV の行（1 行目が見出し）。コードではいちばんずれない' },
    endLine: { type: 'number', description: '範囲の終わりの行（省くと line の 1 行）' },
    selector: { type: 'string', description: 'CSS selector for Markdown or HTML. For tables, prefer targetText. In tbody tr:nth-child(n), the first data row is 1 (header excluded).' },
    targetText: { type: 'string', description: 'First occurrence of this text. For tables, use unique text from the target cell on its own, without line or selector.' },
    x: { type: 'number', description: '左上（arrow・line は始まり）。0〜1 は割合、1 より大きいと px。line・selector・targetText と一緒なら、その行・要素の箱の中の位置。無ければ画像・文書の全体の中' },
    y: { type: 'number' },
    w: { type: 'number' },
    h: { type: 'number' },
    x2: { type: 'number', description: 'arrow・line の終わり（省くと行・要素を右から指す）' },
    y2: { type: 'number' },
    points: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: 'pencil の点の列 [[x, y], …]（各点は 2 つの数。座標の決まりは x・y と同じ）' },
    label: { type: 'string', description: 'Write in the interface language. Give a short role heading (up to 12 characters) or the comment text. Do not copy the text on screen.' },
  },
  required: ['shape'],
};
const STEP_SCHEMA = {
  type: ['object', 'null'],
  properties: { current: { type: 'number' }, total: { type: 'number' }, title: { type: 'string' } },
  required: ['current', 'total'],
  description: 'Step progress shown above the preview. Write the title in the interface language. Pass null to clear.',
};

function registerTools(): void {
  registerTool({
    name: 'content_open',
    description: '既存のプレビューを前に出すには id だけを渡す。新しいタブを出すには kind: explain＝画像に印を描いて説明 / annotate＝人に画像へ線とコメントを書いてもらう / table＝表 / markdown＝文書 / html＝単体の HTML（外部ページはシェルで agent-browser open <URL> を実行し、専用ブラウザーで開く） / file＝PC のファイル（画像・Markdown・HTML・CSV・PDF・コード）。'
      + 'どの種類にも marks（8 色の丸・四角・矢印・下線・えんぴつ・コメントの札）と step を一緒に渡せ、最初の印まで自動で送る。'
      + 'ピンの無い窓は 1 枚で、タブが足される。人はどのタブにも線とコメントを書け、次の頼みに付いて届く（AI の印は人の書き込みとは別の層で、AI には送り返さない）。'
      + '自分で作った絵や文書は、ファイルに書いて file で出す（後から一部だけ直せる）。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '前に出すタブの id（content_open の結果または content_list）。ほかの引数は不要。' },
        kind: { type: 'string', enum: ['explain', 'annotate', 'table', 'markdown', 'html', 'file'] },
        title: { type: 'string', description: 'For a table, use the same language as its headings and notes.' },
        image: { type: 'string', description: '画像のファイルのパス・http(s) の URL・data: の URL（explain・annotate）' },
        marks: { type: 'array', items: MARK_SCHEMA, description: '最初に描く印（どの種類の窓にも。順に番号が付く）' },
        step: STEP_SCHEMA,
        table: {
          type: 'object',
          description: 'Use the interface language for all generated headings, labels, cell text and notes unless the user requests another language. Preserve source values.',
          properties: {
            columns: { type: 'array', items: { type: 'string' } },
            rows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number'] } } },
            sum: { type: 'boolean', description: '数の列の合計の行を足す' },
          },
          required: ['columns', 'rows'],
        },
        markdown: { type: 'string' },
        html: { type: 'string', description: 'HTML の全文（html）' },
        file: { type: 'string', description: 'PC のファイルのパス（file）' },
      },
    },
    run: async (input: OpenInput) => openContent(input ?? {}),
  });
  registerTool({
    name: 'content_close',
    description: '出したタブを閉じる。id を省くと、ピンの無い窓のタブを全部閉じる。人がピンを付けた窓のタブは閉じない（閉じるのは人）。',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } } },
    run: async (input: { id?: string }) => closeContent(input?.id),
  });
  registerTool({
    name: 'content_list',
    description: '出ているタブの一覧（id・種類・題・人がピンを付けた窓か・step＝ステップ解説の進み具合・focus＝直近に指した所）。割り込みの質問に答えた後は、ここの step と focus を見て元の所へ戻って続ける。',
    inputSchema: { type: 'object', properties: {} },
    run: async () => JSON.stringify(list().map(({ id, kind, title, pinned, step, focus }) => ({ id, kind, title, pinned, ...(step ? { step } : {}), ...(focus ? { focus } : {}) }))),
  });
  registerTool({
    name: 'content_draw',
    description: '印（注釈）を描くための道具。replace でも表の列や文書の中身は変えられない。中身を変えるには content_open に id を付けず、修正後の表（table）や文書の全体を渡して新しいタブに出す。id を渡すと既存のタブを前に出すだけ。'
      + '出ているタブ（画像・コード・Markdown・表・HTML のどれでも）に AI の印を 8 色で描き、最初の新しい印まで自動で送る（ページは読み直さず、人のスクロールの位置を保つ）。'
      + '置き場所は、コードは line（と endLine）、表は目的のセルに固有の targetText を優先し、行全体なら見出しを 1 と数えて line を使う。Markdown・HTML は targetText か selector、画像は x・y（0〜1 は割合、1 より大きいと px）がずれにくい。'
      + 'mode: append＝印を足す（既定）/ replace＝前の印だけを描き直す / clear＝AI の印だけを全部消す。'
      + 'コードや設計書をステップ解説するときは、詳しいことは画面に出したまま、mode: replace と step（{ current, total, title }）を付けて今の所だけを囲み、要点だけを短く話す。'
      + '途中で人が声で割り込んで質問したら、まず答え、その後 content_list の step と focus を見て元の所へ戻り（同じ印を描き直して）続きを説明する。'
      + '全体を説明するときは、語ごとに囲まず、意味のまとまり 2〜4 個を rect か circle で大きめに囲み（印には順に 1, 2, … の番号が付く）、label は 12 文字までの役割の見出しにする（画面の文を写さない）。'
      + '話すときは結論を 1 文、続けてまとまりごとに 1 文を [[point:1]]・[[point:2]] … で始めて役割と判断だけを言う（読み上げに合わせて指差しがその印へ動き、見えない所なら送る）。まず 2〜4 個で止め、詳しくは聞かれてから。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'タブの id（c3 など）。出ているタブが 1 枚だけなら省ける' },
        marks: { type: 'array', items: MARK_SCHEMA },
        mode: { type: 'string', enum: ['append', 'replace', 'clear'], description: '既定 append' },
        scroll: { type: 'boolean', description: '新しく描いた最初の印まで送る（既定 true）' },
        step: STEP_SCHEMA,
      },
    },
    run: async (input: { id?: string; marks?: unknown; mode?: ContentDrawMode; scroll?: boolean; step?: ContentStep | null }) =>
      drawContent(input?.id, input?.marks ?? [], { mode: input?.mode, scroll: input?.scroll, step: input?.step }),
  });
}

export function registerContent(): void {
  setContentPointer(pointContent);
  registerTools();
  registerPleiadHost();
  onReread(rereadShown);
  // 人がタブや窓を閉じた → 見せたものの控えを消し、星に知らせる
  onTabsChange(() => {
    const open = openTabs();
    for (const s of allShown()) if (!open.has(s.id) && Date.now() - s.openedAt > 5000) forgetShown(s.id);
    starFx();
  });
  handle('content:list', () => list());
  // 頼みの行の縮み絵を押した → 送った絵をコンテンツの窓に出し直す（承認済みモック 05-annotation の 05-1 の B）。
  // 出ていれば同じタブを前に出す。開けるのは送った絵を残す所（sentDir）の中だけ
  const reopened = new Map<string, string>();
  handle('content:openSent', async ({ path, name }) => {
    const file = resolve(path);
    if (dirname(file) !== resolve(sentDir())) return;
    const id = reopened.get(file);
    const s = id ? getShown(id) : undefined;
    if (s) { showTab(s); return; }
    const msg = await openContent({ kind: 'file', file, title: name });
    const opened = /id: (c\d+)/.exec(toolResultText(msg))?.[1];
    if (opened) reopened.set(file, opened);
  });
  // e2e（tests/e2e/flow-content.mjs）が AI を呼ばずに入口を呼ぶための口。ALBIREO_E2E_CONTENT のときだけ置く
  if (process.env['ALBIREO_E2E_CONTENT']) {
    (globalThis as Record<string, unknown>)['__albireoContent'] = { openContent, closeContent, drawContent, listContent, peekSend, pointContent, windows: windowsSummary };
  }
}
