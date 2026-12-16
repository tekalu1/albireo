// コンテンツの窓（AI が出して説明する。複数・AI が閉じる・固定したものは閉じない・線とコメントを AI に渡す）。持ち主：単位 E。
// 道具 content_open / content_close / content_list / content_draw を registerTool で登録する（@shared/content の CONTENT_TOOLS）。
import { app, clipboard, ClipboardItem } from 'electron';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AnnotationSend, ContentKind, ContentMark, ContentSpec, ContentTable, ContentWindowState, ContentDemo } from '@shared/content';
import { sendTurn } from '../agents';
import { handle, sendTo } from '../ipc/handle';
import { registerTool } from '../tools/registry';
import { loadContentImage } from './image';
import { annotationMessage, pickReplace, splitClose } from './logic';
import { ensureOverlay, hideOverlay, lang, orbInOverlay, overlay, overlayReady, setHit, showOverlay, takeFocus } from './overlay';
import { runLive, runShots } from './shots';
import { getMainWindow, onOrbMove } from '../windows/main-window';

const wins = new Map<string, ContentWindowState>();
const specs = new Map<string, ContentSpec>();
const closing = new Map<string, () => void>();
let seq = 0;

const list = (): ContentWindowState[] => [...wins.values()].sort((a, b) => a.openedAt - b.openedAt);

function changed(): void {
  const w = overlay();
  if (w) sendTo(w, 'content:changed', list());
  if (!wins.size) setTimeout(() => { if (!wins.size) hideOverlay(); }, 0);
}

/** 星（A のメインの窓）に、窓が出た・戻ったことを知らせる（星がふくらみ、窓のほうを見る） */
function starFx(kind: 'emerge' | 'retract'): void {
  const m = getMainWindow();
  if (m && !m.isDestroyed()) sendTo(m, 'win:contentFx', { kind, left: wins.size });
}

function forget(id: string): void {
  const had = wins.has(id);
  wins.delete(id);
  specs.delete(id);
  closing.get(id)?.();
  closing.delete(id);
  changed();
  // 画面の側は星へ戻る動きを終えてから content:closed を送る（＝星に着いた）
  if (had) starFx('retract');
}

/** 画面の側が閉じる動きを終えるまで待つ（来なければ時間で切る） */
function waitClosed(id: string, ms = 6000): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(() => { closing.delete(id); resolve(); }, ms);
    closing.set(id, () => { clearTimeout(t); resolve(); });
  });
}

// ---------- 道具の中身（試験や画面写しからも呼ぶ） ----------
export interface OpenInput {
  kind?: ContentKind;
  title?: string;
  image?: string;
  marks?: ContentMark[];
  table?: ContentTable;
  markdown?: string;
  demo?: ContentDemo;
  alongside?: boolean;
}

const DEMO_KIND: Record<ContentDemo, ContentKind> = { sales: 'explain', lp: 'annotate', quotes: 'table', notes: 'markdown' };

export async function openContent(input: OpenInput): Promise<string> {
  const kind: ContentKind = input.demo ? DEMO_KIND[input.demo] : input.kind ?? (input.table ? 'table' : input.markdown ? 'markdown' : input.image ? 'explain' : 'markdown');
  const id = `c${++seq}`;
  const spec: ContentSpec = { id, kind, title: String(input.title ?? '').slice(0, 120) };
  if (input.demo) spec.demo = input.demo;
  if (input.demo === 'lp' && !spec.title) spec.title = 'lp-draft.png'; // 書き込みの文で画像を名前で指す
  if (!input.demo) {
    if (kind === 'explain' || kind === 'annotate') {
      if (!input.image) return `${kind} の窓には image（画像のパス・URL・data: の URL）が要ります。`;
      spec.image = await loadContentImage(input.image);
      if (!spec.title) spec.title = spec.image.name;
      if (input.marks?.length) spec.marks = input.marks;
    }
    if (kind === 'table') {
      if (!input.table?.columns?.length) return 'table の窓には table.columns と table.rows が要ります。';
      spec.table = { columns: input.table.columns.map(String), rows: (input.table.rows ?? []).map((r) => r.map((v) => (typeof v === 'number' ? v : String(v)))), sum: !!input.table.sum, best: input.table.best };
    }
    if (kind === 'markdown') spec.markdown = String(input.markdown ?? '');
  }
  const replace = pickReplace(list(), !!input.alongside);
  const win = await ensureOverlay();
  wins.set(id, { id, kind, title: spec.title, pinned: false, max: false, openedBy: 'ai', openedAt: Date.now() + seq / 1000 });
  specs.set(id, spec);
  if (replace) { wins.delete(replace); specs.delete(replace); }
  showOverlay();
  sendTo(win, 'content:open', { spec, pinned: false, replace });
  starFx('emerge');
  changed();
  const head = `窓を出しました（id: ${id}・${kind}）。`;
  return replace ? `${head}固定していない窓 ${replace} と入れ替えました。` : head;
}

export async function closeContent(id?: string): Promise<string> {
  const { close, keep } = splitClose(list(), id);
  if (id && !wins.has(id)) return `窓 ${id} はありません。`;
  const w = overlay();
  for (const c of close) {
    if (!w) break;
    const done = waitClosed(c);
    sendTo(w, 'content:close', { id: c });
    await done;
    const timedOut = wins.has(c); // 画面から content:closed が来ず、時間で切った（forget を通っていない）
    wins.delete(c);
    specs.delete(c);
    if (timedOut) starFx('retract');
  }
  for (const k of keep) if (w) sendTo(w, 'content:pinTouch', { id: k });
  changed();
  const parts: string[] = [];
  if (close.length) parts.push(`${close.length} 枚を閉じました（${close.join('・')}）。`);
  if (keep.length) parts.push(`人が手前に固定した窓（${keep.join('・')}）は閉じません。閉じるのは人です。`);
  return parts.join('') || '閉じる窓はありません。';
}

/** 人が最後に書き込みを送った窓（AI が古い id や名前で content_draw を呼んでも、送った元の窓に描く） */
let lastAnnotated = '';
const isImage = (s: ContentWindowState | undefined) => !!s && (s.kind === 'explain' || s.kind === 'annotate');

/** content_draw の id を窓に解く：そのまま → 「window c3」などから c\d+ → 書き込みを送った窓 → 画像の窓が 1 枚だけならそれ */
export function resolveDrawId(raw: string): string {
  const id = String(raw ?? '').trim();
  if (wins.has(id)) return id;
  const m = /\bc\d+\b/.exec(id)?.[0];
  if (m && wins.has(m)) return m;
  if (isImage(wins.get(lastAnnotated))) return lastAnnotated;
  const imgs = list().filter(isImage);
  return imgs.length === 1 ? imgs[0]!.id : id;
}

export function drawContent(rawId: string, marks: ContentMark[]): string {
  const id = resolveDrawId(rawId);
  const s = wins.get(id);
  if (!s) {
    const open = list().map((x) => `${x.id}（${x.kind}）`).join('・');
    return open ? `窓 ${rawId} はありません。いま出ている窓: ${open}。` : `窓 ${rawId} はありません。いま出ている窓はありません。`;
  }
  if (s.kind !== 'explain' && s.kind !== 'annotate') return `窓 ${id} は画像の窓ではありません（${s.kind}）。`;
  const w = overlay();
  if (w) sendTo(w, 'content:draw', { id, marks });
  const spec = specs.get(id);
  if (spec) spec.marks = [...(spec.marks ?? []), ...marks];
  return `窓 ${id}（${s.title || s.kind}）は開いています。印を ${marks.length} 個描きました。`;
}

export const listContent = (): ContentWindowState[] => list();

/** 画面写しで頁を読み直すたびに、窓の控えを空にする */
export function resetContent(): void {
  wins.clear();
  specs.clear();
  lastAnnotated = '';
  for (const r of closing.values()) r();
  closing.clear();
}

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
    description: '画面の右に、説明のための窓を出す（星から出る）。kind: explain＝画像に印（丸・矢印・下線）と番号を描いて説明 / annotate＝人に画像へ線とコメントを書いてもらう / table＝表 / markdown＝文書。固定していない窓は 1 枚で、新しく出すと入れ替わる（alongside:true なら並べる）。人が固定した窓は残る。',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['explain', 'annotate', 'table', 'markdown'] },
        title: { type: 'string' },
        image: { type: 'string', description: '画像のファイルのパス・http(s) の URL・data: の URL（explain・annotate）' },
        marks: { type: 'array', items: MARK_SCHEMA, description: 'explain で描く印（順に描く）' },
        table: {
          type: 'object',
          properties: {
            columns: { type: 'array', items: { type: 'string' } },
            rows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number'] } } },
            sum: { type: 'boolean', description: '数の列の合計の行を足す' },
            best: { type: 'number', description: '印を付ける列（0 始まり）' },
          },
          required: ['columns', 'rows'],
        },
        markdown: { type: 'string' },
        alongside: { type: 'boolean', description: '入れ替えずに並べる' },
        demo: { type: 'string', enum: ['sales', 'lp', 'quotes', 'notes'], description: '用意した例（売上の週報・LP の案・見積もりの比べ・会議の要点）' },
      },
    },
    run: async (input: OpenInput) => openContent(input ?? {}),
  });
  registerTool({
    name: 'content_close',
    description: '出した窓を閉じる（AI のカーソルが閉じるを押し、星へ戻る）。id を省くと、固定していない窓を全部閉じる。人が手前に固定した窓は閉じない（閉じるのは人）。',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } } },
    run: async (input: { id?: string }) => closeContent(input?.id),
  });
  registerTool({
    name: 'content_list',
    description: '出ている窓の一覧（id・種類・題・人が固定したか・最大化か）。',
    inputSchema: { type: 'object', properties: {} },
    run: async () => JSON.stringify(list().map(({ id, kind, title, pinned, max }) => ({ id, kind, title, pinned, max }))),
  });
  registerTool({
    name: 'content_draw',
    description: '出ている画像の窓（explain・annotate）に印を足して描く。座標は 0〜1 なら画像の割合、1 より大きいと画像の px。',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, marks: { type: 'array', items: MARK_SCHEMA } }, required: ['id', 'marks'] },
    run: async (input: { id: string; marks: ContentMark[] }) => drawContent(input.id, input.marks ?? []),
  });
}

// ---------- 人が書き込みを AI に渡す ----------
let annotationSink: ((text: string, png: Buffer) => Promise<void>) | null = null;
/** 画面写しのときは、送らずにファイルへ書く */
export function setAnnotationSink(fn: typeof annotationSink): void { annotationSink = fn; }

async function sendAnnotation(req: AnnotationSend) {
  const spec = specs.get(req.id);
  if (wins.has(req.id)) lastAnnotated = req.id;
  const name = spec?.image?.name || spec?.title || 'image';
  const text = annotationMessage(req.note, req.comments ?? [], name, lang());
  let png: Buffer | null = null;
  const m = /^data:image\/png;base64,(.+)$/s.exec(req.png || '');
  if (m) png = Buffer.from(m[1]!, 'base64');
  else if (req.rect) {
    const w = overlay();
    const r = req.rect;
    if (w) png = (await w.webContents.capturePage({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) })).toPNG();
  }
  if (!png || !png.length) return { ok: false };
  if (annotationSink) { await annotationSink(text, png); return { ok: true }; }
  const dir = join(tmpdir(), 'albireo-content');
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${req.id}-${Date.now()}.png`);
  await writeFile(path, png);
  const { turnId } = sendTurn({ text, via: 'text', attachments: [path] });
  return { ok: true, turnId };
}

/** ⋮ のコピー。文字ならそのまま、無ければ透明な窓の rect を撮って画像で置く */
async function copyContent(req: { id: string; rect?: { x: number; y: number; width: number; height: number }; text?: string }) {
  if (!wins.has(req.id)) return { ok: false };
  if (typeof req.text === 'string') { await clipboard.writeText(req.text); return { ok: true }; }
  const w = overlay(), r = req.rect;
  if (!w || !r || r.width < 1 || r.height < 1) return { ok: false };
  const img = await w.webContents.capturePage({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) });
  if (img.isEmpty()) return { ok: false };
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(img.toPNG())], { type: 'image/png' }) })]);
  return { ok: true };
}

export function registerContent(): void {
  registerTools();
  // 星の場所が変わった（開閉・星の大きさ・画面の大きさ）→ 窓の出どころ（.cw-orb）を置き直す
  onOrbMove(() => { const w = overlay(); if (w) sendTo(w, 'content:orb', orbInOverlay()); });
  handle('content:list', () => list());
  handle('content:get', ({ id }) => specs.get(id) ?? null);
  handle('content:ready', () => { overlayReady(); return { orb: orbInOverlay() }; });
  handle('content:pin', ({ id, pinned }) => { const w = wins.get(id); if (w) { w.pinned = pinned; changed(); } });
  handle('content:max', ({ id, max }) => { const w = wins.get(id); if (w) { w.max = max; changed(); } });
  handle('content:closed', ({ id }) => forget(id));
  handle('content:sendAnnotation', (req) => sendAnnotation(req));
  handle('content:copy', (req) => copyContent(req));
  handle('content:hit', ({ over }) => setHit(over));
  handle('content:focus', () => takeFocus());
  handle('content:shotReady', ({ name }) => { shotWaiters.get(name)?.(); shotWaiters.delete(name); });
  if (process.env.ALBIREO_E_SHOTS) void app.whenReady().then(() => runShots(process.env.ALBIREO_E_SHOTS!));
  else if (process.env.ALBIREO_E_LIVE) void app.whenReady().then(() => runLive(process.env.ALBIREO_E_LIVE!));
}

// 画面写しの合図（shots.ts が待つ）
const shotWaiters = new Map<string, () => void>();
export function waitShotReady(name: string, ms = 30000): Promise<boolean> {
  return new Promise((resolve) => {
    const t = setTimeout(() => { shotWaiters.delete(name); resolve(false); }, ms);
    shotWaiters.set(name, () => { clearTimeout(t); resolve(true); });
  });
}
