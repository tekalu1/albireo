// コンテンツの窓（AI が出して説明する）。持ち主：単位 E。
// 道具 content_open / content_close / content_list / content_draw を registerTool で登録する（@shared/content の CONTENT_TOOLS）。
// 窓の見た目・動き・操作（タブ・ピン・コメント・書き込み・送り方）は Pleiad のプレビューの写し（src/pleiad/）。ここは AI が見せる入口だけで、
// Pleiad につなぐ所は ./pleiad-host.ts にまとめてある。
import { readFile, stat } from 'node:fs/promises';
import { basename, dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ContentKind, ContentMark, ContentTable, ContentWindowState } from '@shared/content';
import type { ToolResult } from '@shared/tools';
import { handle, sendTo } from '../ipc/handle';
import { registerTool } from '../tools/registry';
import { toolFailure, toolResultText } from '../tools/result';
import { getMainWindow } from '../windows/main-window';
import { loadContentImage } from './image';
import { embedsExternalPage, externalPage } from './external';
import { addShown, allShown, closeTab, focusContent, forgetShown, getShown, onReread, onTabsChange, openTabs, peekSend, registerPleiadHost, sentDir, showTab, windowsSummary, type Shown } from './pleiad-host';

let seq = 0;
const FILE_MAX = 8 * 1024 * 1024;

const list = (): ContentWindowState[] => {
  const tabs = openTabs();
  return allShown().filter((s) => tabs.has(s.id)).sort((a, b) => a.openedAt - b.openedAt)
    .map((s) => ({ id: s.id, kind: s.kind, title: s.title || s.name, pinned: tabs.get(s.id)!.pinned, openedAt: s.openedAt }));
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
  marks?: ContentMark[];
  table?: ContentTable;
  markdown?: string;
  html?: string;
  file?: string;
}

/** 表を CSV にする（Pleiad のプレビューは表を CSV の種類で見せる） */
function tableCsv(t: ContentTable): string {
  const cell = (v: string | number) => { const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = t.rows.map((r) => r.map((v) => (typeof v === 'number' ? v : String(v))));
  if (t.sum) rows.push(t.columns.map((_, i) => (i === 0 ? '合計' : rows.every((r) => typeof r[i] === 'number') ? rows.reduce((a, r) => a + (r[i] as number), 0) : '')));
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
    return result === 'focused' ? '指定したタブと窓を前に出しました。' : 'タブを選択し、窓を前に出すよう要求しました。前面になったかは未確認です。';
  }
  const kind: ContentKind = input.kind ?? (input.file ? 'file' : input.table ? 'table' : input.html !== undefined ? 'html' : input.image ? 'explain' : 'markdown');
  if (input.url || (kind === 'file' && /^\s*https?:\/\//i.test(input.file ?? ''))) return externalPage;
  const id = `c${++seq}`;
  const title = String(input.title ?? '').slice(0, 120);
  let body: Omit<Shown, 'id' | 'n' | 'openedAt' | 'title' | 'kind'>;
  try {
    if (kind === 'explain' || kind === 'annotate') {
      if (!input.image) return toolFailure(`${kind} の窓には image（画像のパス・URL・data: の URL）が要ります。`);
      const img = await loadContentImage(input.image);
      body = { name: img.name, coarse: 'image', what: 'image', bytes: img.bytes, mime: img.mime, w: img.w, h: img.h, marks: input.marks?.length ? input.marks : undefined, file: localFile(input.image) };
    } else if (kind === 'table') {
      if (!input.table?.columns?.length) return toolFailure('table の窓には table.columns と table.rows が要ります。');
      body = { name: `${title || 'table'}.csv`, coarse: 'table', what: 'doc', text: tableCsv(input.table), delimiter: ',' };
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
  if (!showTab(s)) { forgetShown(id); return toolFailure('窓を出せませんでした（主の窓がまだありません）。'); }
  starFx();
  return `窓にタブを出しました（id: ${id}・${kind}）。`;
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

const isImage = (s: Shown | undefined) => !!s && s.coarse === 'image';
/** content_draw の id を窓に解く：そのまま → 「window c3」などから c\d+ → 画像の窓が 1 枚だけならそれ */
export function resolveDrawId(raw: string): string {
  const id = String(raw ?? '').trim();
  const open = openTabs();
  if (open.has(id)) return id;
  const m = /\bc\d+\b/.exec(id)?.[0];
  if (m && open.has(m)) return m;
  const imgs = [...open.keys()].filter((k) => isImage(getShown(k)));
  return imgs.length === 1 ? imgs[0]! : id;
}

export function drawContent(rawId: string, marks: ContentMark[]): ToolResult {
  const id = resolveDrawId(rawId);
  const s = getShown(id);
  if (!s || !openTabs().has(id)) {
    const open = list().map((x) => `${x.id}（${x.kind}）`).join('・');
    return toolFailure(open ? `窓 ${rawId} はありません。いま出ている窓: ${open}。` : `窓 ${rawId} はありません。いま出ている窓はありません。`);
  }
  if (!isImage(s)) return toolFailure(`窓 ${id} は画像の窓ではありません（${s.kind}）。`);
  s.marks = [...(s.marks ?? []), ...marks];
  const m = getMainWindow();
  if (m && !m.isDestroyed()) sendTo(m, 'content:changed', { id });
  showTab(s);
  return `窓 ${id}（${s.title || s.name}）は開いています。印を ${marks.length} 個描きました。`;
}

export const listContent = (): ContentWindowState[] => list();

// ---------- 道具の登録 ----------
const MARK_SCHEMA = {
  type: 'object',
  properties: {
    shape: { type: 'string', enum: ['circle', 'rect', 'arrow', 'line', 'underline'] },
    x: { type: 'number', description: '左上（arrow・line は始まり）。0〜1 は画像の割合、1 より大きいと画像の px' },
    y: { type: 'number' },
    w: { type: 'number' },
    h: { type: 'number' },
    x2: { type: 'number', description: 'arrow・line の終わり' },
    y2: { type: 'number' },
    label: { type: 'string', description: '番号の横に並べる説明（短く）' },
  },
  required: ['shape', 'x', 'y'],
};

function registerTools(): void {
  registerTool({
    name: 'content_open',
    description: '既存のプレビューを前に出すには id だけを渡す。新しいタブを出すには kind: explain＝画像に印（丸・矢印・下線）と番号を描いて説明 / annotate＝人に画像へ線とコメントを書いてもらう / table＝表 / markdown＝文書 / html＝単体の HTML（外部ページはシェルで agent-browser open <URL> を実行し、専用ブラウザーで開く） / file＝PC のファイル（画像・Markdown・HTML・CSV・PDF・コード）。ピンの無い窓は 1 枚で、タブが足される。人はどのタブにも線とコメントを書け、次の頼みに付いて届く。自分で作った絵や文書は、ファイルに書いて file で出す（後から一部だけ直せる）。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '前に出すタブの id（content_open の結果または content_list）。ほかの引数は不要。' },
        kind: { type: 'string', enum: ['explain', 'annotate', 'table', 'markdown', 'html', 'file'] },
        title: { type: 'string' },
        image: { type: 'string', description: '画像のファイルのパス・http(s) の URL・data: の URL（explain・annotate）' },
        marks: { type: 'array', items: MARK_SCHEMA, description: 'explain で描く印（順に描く）' },
        table: {
          type: 'object',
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
    description: '出ているタブの一覧（id・種類・題・人がピンを付けた窓か）。',
    inputSchema: { type: 'object', properties: {} },
    run: async () => JSON.stringify(list().map(({ id, kind, title, pinned }) => ({ id, kind, title, pinned }))),
  });
  registerTool({
    name: 'content_draw',
    description: '出ている画像のタブ（explain・annotate）に印を足して描く。座標は 0〜1 なら画像の割合、1 より大きいと画像の px。',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, marks: { type: 'array', items: MARK_SCHEMA } }, required: ['id', 'marks'] },
    run: async (input: { id: string; marks: ContentMark[] }) => drawContent(input.id, input.marks ?? []),
  });
}

export function registerContent(): void {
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
    (globalThis as Record<string, unknown>)['__albireoContent'] = { openContent, closeContent, drawContent, listContent, peekSend, windows: windowsSummary };
  }
}
