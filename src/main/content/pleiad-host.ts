// Pleiad のプレビュー（src/pleiad/ の写し）を Albireo の main につなぐアダプター。main の側で Albireo 用に書くのはここだけ。
// 吸収するもの（Pleiad にしか無いもの）:
//  1. Pleiad のローカルのサーバー。窓（preview-window.html）・中のページ（/_pleiad/s/<会話>/file）・ページの API（/_pleiad/s/<会話>/api/*）を
//     同じ http の origin で配る。Pleiad の写しは origin を event.origin === location.origin と http(s) の origin で確かめる
//     （desktop/window-trust.cjs・web/preview-tab-rule.mjs・web/pages/bridge.mjs）ので、file:// や独自のスキームでは動かない。
//     そこで既定の session の http を protocol.handle で受け、APP_ORIGIN と HTML_ORIGIN の分だけ答え、ほかは素通しにする（ポートは開かない）。
//  2. Pleiad の desktop/main.cjs が desktop/preview-windows.cjs に渡す deps（窓の信頼の表・主の窓・外で開く）。
//  3. 会話とスレッド。会話の鍵（scope）は Albireo では 1 つ（SCOPE）。AI が見せたものは Pleiad の「回答の中のパスの無いもの」（ChatRef）として扱う。
//  4. 送る口。Pleiad の web/composer/chat-delivery.mjs が送る時にコメントと書き込みを足すのと同じことを、Albireo の sendTurn の前で行う。
//  5. 右パネル。Albireo に右パネルは無いので、窓の ⋮ の「右パネルに入れる」は同じタブを窓へ戻す。
//  6. 開いたファイルの変化の見張り（Pleiad の core/page-watch.mjs を写して使う。知らせ方は core/browser-unify-ws.mjs の pageChanged）。
import { app, BrowserWindow, WebContentsView, ipcMain, nativeTheme, net, protocol, screen, session, shell, type WebFrameMain } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { AgentInvoke } from '@shared/agent';
import type { ContentAiState, ContentKind, ContentNotes, SentPicture } from '@shared/content';
import { createPageWatch } from '../../pleiad/core/page-watch.mjs';
import { commentMessage } from '../../pleiad/web/comment-text.mjs';
import { sendTurn } from '../agents';
import { imageDetail } from '../image-detail';
import { logCrash } from '../crash-log';
import { handle, sendTo } from '../ipc/handle';
import { loadSettings } from '../store/settings';
import { lookAt } from '@shared/screen-board';
import { getMainWindow, getOrbBounds } from '../windows/main-window';
import { raisePreview } from './preview-raise';
import { focusTab, previewWindowClass } from './focus';
import { desktopDraftSent, linkDesktopDraft, type DesktopDraftPicture } from '../computer/board-link';
import { withMarksScript } from './html-marks';
import { focusOf as focusSummary, markedSvg, type MarkState } from './marks';
import { APP_ORIGIN, HTML_ORIGIN } from './origin';
import { trackPreviewWindowTrust } from './preview-window-registry';

export { APP_ORIGIN };

const dev = process.env['ELECTRON_RENDERER_URL'];
/** 会話の鍵。Albireo の会話は 1 つ */
export const SCOPE = 'albireo';
const PAGE_PREFIX = `/_pleiad/s/${SCOPE}/`;

// ---------- 見せているもの ----------
/** Pleiad の web/ui/preview/comments.ts の ChatRef の what */
type What = 'image' | 'doc' | 'html' | 'code';
/** 見せているもの。AI の印（marks）・ステップ（step）・戻る所（focus）は MarkState（./marks.ts） */
export interface Shown extends MarkState {
  id: string;
  kind: ContentKind;
  title: string;
  /** Pleiad の kindOf に渡す名前（拡張子で種類を決める） */
  name: string;
  /** Pleiad のサーバーの種類（web/ui/preview/kinds.ts の kindOf の coarse） */
  coarse: 'image' | 'markdown' | 'html' | 'table' | 'text' | 'pdf' | 'unsupported';
  what: What;
  n: number;
  openedAt: number;
  bytes?: Buffer;
  mime?: string;
  w?: number;
  h?: number;
  text?: string;
  delimiter?: string;
  /** 中身を読んだ PC のファイル（file の窓と、パスで渡した画像）。変化を見張って読み直す */
  file?: string;
  /** ファイルを読み直した回数と時刻（ページの版と「取得」の時刻に出す） */
  rev?: number;
  readAt?: number;
}
const shown = new Map<string, Shown>();
const counts = new Map<What, number>();
export const getShown = (id: string) => shown.get(id);
export const allShown = () => [...shown.values()];
export function addShown(s: Omit<Shown, 'n'>): Shown {
  const n = (counts.get(s.what) ?? 0) + 1;
  counts.set(s.what, n);
  const full = { ...s, n };
  shown.set(s.id, full);
  return full;
}
export const forgetShown = (id: string) => {
  const s = shown.get(id);
  // 閉じたタブの持ち主の分だけ見張りを外す（Pleiad の pageWatch コマンドの remove と同じ。同じファイルを出しているほかのタブの分は残る）
  if (s?.file) pageWatch.remove(SCOPE, s.file, 'file', id);
  shown.delete(id); htmlKeys.delete(id);
};
/**
 * タブの URL（Pleiad の読み取り専用ページと同じ形。web/pages/bridge.mjs が会話の鍵とページを読む）。
 * watchOwner は見張りの持ち主（Pleiad の core/browser-unify-ws.mjs の pageUrl と同じ。bridge.mjs の api() が API の読み込みに付ける）。
 * Albireo はタブ 1 枚に見せたもの 1 つなので、持ち主は見せたものの id
 */
export const tabUrl = (id: string) => `${APP_ORIGIN}${PAGE_PREFIX}file?path=${encodeURIComponent(id)}&watchOwner=${encodeURIComponent(id)}`;
const idOfUrl = (url: string) => { try { const u = new URL(url); return u.origin === APP_ORIGIN && u.pathname === `${PAGE_PREFIX}file` ? u.searchParams.get('path') : null; } catch { return null; } };

// ---------- AI の印 ----------
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
/** ページへ渡す AI の層の中身（api/content と pleiad:page-command の ai-marks） */
export function aiState(s: Shown): ContentAiState {
  return { marks: s.marks ?? [], step: s.step ?? null, seq: s.drawSeq ?? 0, scroll: !!s.scroll, focusIndex: s.focusIndex ?? 0,
    activeIndex: s.activeIndex ?? null, pointSeq: s.pointSeq ?? 0 };
}
// 大きな画像を札のために本体で展開しない。4K までは画像内の文字・線も避ける。
const MAX_DETAIL_PIXELS = 4096 * 2160;
/** 画像のバイト列（AI の印があれば描き込んだ SVG。px の分からない画像には描けない） */
function rawOf(s: Shown): { body: Buffer; type: string } | null {
  if (s.bytes) {
    if (s.coarse === 'image' && s.marks?.length && s.w && s.h) {
      const detail = s.w * s.h <= MAX_DETAIL_PIXELS ? imageDetail(s.bytes) : undefined;
      const svg = markedSvg({ w: s.w, h: s.h, mime: s.mime, bytes: s.bytes }, s.marks, detail);
      return { body: Buffer.from(svg), type: 'image/svg+xml' };
    }
    return { body: s.bytes, type: s.mime ?? 'application/octet-stream' };
  }
  if (s.text !== undefined) return { body: Buffer.from(s.text, 'utf8'), type: 'text/plain; charset=utf-8' };
  return null;
}

// ---------- 開いたファイルの変化（Pleiad の core/page-watch.mjs と core/browser-unify-ws.mjs の pageChanged） ----------
/** ファイルから中身を読み直す口（読み方は index.ts の fileContent・loadContentImage） */
type Reread = (s: Shown) => Promise<Partial<Shown>>;
let reread: Reread | null = null;
export const onReread = (fn: Reread) => { reread = fn; };
const pageWatch = createPageWatch({ emit: (_scope: string, file: string) => { void pageChanged(file); } });
/** タブの中のページ（iframe）。Pleiad のサーバーが Chrome のタブへ Runtime.evaluate で届けるのを、Electron の frame で行う */
function tabFrames(id: string): WebFrameMain[] {
  const out: WebFrameMain[] = [];
  for (const e of windows?.entries.values() ?? []) {
    if (e.win.isDestroyed()) continue;
    for (const frame of e.win.webContents.mainFrame.framesInSubtree) if (idOfUrl(frame.url) === id) out.push(frame);
  }
  return out;
}
/** 追っていたファイルが変わった。そのファイルを出しているタブへだけ知らせる（読み直すか「更新を表示」を出すかはページが決める） */
async function pageChanged(filePath: string): Promise<void> {
  const norm = (value: string) => String(value ?? '').replaceAll('\\', '/');
  const target = process.platform === 'win32' ? norm(filePath).toLowerCase() : norm(filePath);
  const same = (value: string) => (process.platform === 'win32' ? norm(value).toLowerCase() : norm(value)) === target;
  for (const s of [...shown.values()]) {
    if (!s.file || !same(s.file) || !reread) continue;
    // Pleiad のページはファイルを直に読み直す（api/preview）。Albireo の API は読んだ控えから返すので、知らせる前に控えを読み直す。
    // 読めない（消えた・書きかけ）ときは前の中身のまま知らせない（書き終われば次の変化がまた届く）
    try { Object.assign(s, await reread(s), { rev: (s.rev ?? 0) + 1, readAt: Date.now() }); } catch { continue; }
    pageCommand(s.id, { type: 'changed' });
  }
}
/** タブの中のページへ知らせる（Pleiad の pleiad:page-command。ページの ContentPage.tsx が受ける） */
function pageCommand(id: string, detail: Record<string, unknown>): number {
  const frames = tabFrames(id);
  for (const frame of frames) {
    frame.executeJavaScript(`window.dispatchEvent(new CustomEvent('pleiad:page-command',{detail:${JSON.stringify(detail)}}))`)
      .catch(() => { /* タブは既に無い・まだページを読んでいない */ });
  }
  return frames.length;
}
/**
 * AI の印を、ページを読み直さずに今のタブへ届ける（スクロールの位置はそのまま）。届けた枠の数を返す。
 * まだページが無い・読み込み中のときは、ページが api/content を読んだときに同じ中身を受ける（seq で 2 度は動かさない）
 */
export const pushMarks = (s: Shown) => pageCommand(s.id, { type: 'ai-marks', ...aiState(s) });

/**
 * 話している箇所の印を指す（[[point:N]]。pointer-sync.ts から）。N は印に出ている番号（comment を除いた順）。null で外す。
 * ページは読み直さない（画像の版も変えない）。別のアプリに隠れた窓も前に出し、星の目をプレビューの窓へ向ける
 */
export function pointContent(id: string, activeIndex: number | null): void {
  const s = shown.get(id);
  if (!s) return;
  const count = (s.marks ?? []).filter((m) => m.shape !== 'comment').length;
  const next = activeIndex !== null && Number.isInteger(activeIndex) && activeIndex >= 1 && activeIndex <= count ? activeIndex : null;
  if (next === null && (s.activeIndex ?? null) === null) return;
  s.activeIndex = next;
  s.pointSeq = (s.pointSeq ?? 0) + 1;
  if (next !== null) {
    const marks = (s.marks ?? []).filter((m) => m.shape !== 'comment');
    s.focus = focusSummary([marks[next - 1]!]) ?? s.focus;
    focusContent(id);
  }
  pageCommand(s.id, { type: 'ai-point', activeIndex: next, pointSeq: s.pointSeq });
  lookAtPreview(next === null ? null : id);
}
/** 星の目をプレビューの窓（タブの入った窓の真ん中）へ向ける。null で正面 */
function lookAtPreview(id: string | null): void {
  const main = getMainWindow();
  if (!main || main.isDestroyed()) return;
  const url = id ? tabUrl(id) : null;
  const entry = url ? [...windows?.entries.values() ?? []].find((e) => !e.win.isDestroyed() && e.tabs.some((t) => t.url === url)) : undefined;
  if (!entry) { sendTo(main, 'computer:look', null); return; }
  const b = entry.win.getBounds(), orb = getOrbBounds();
  sendTo(main, 'computer:look', lookAt({ x: b.x + b.width / 2, y: b.y + b.height / 2 }, { x: orb.x + orb.width / 2, y: orb.y + orb.height / 2 }));
}

// ---------- ページの API（Pleiad のサーバーの /_pleiad/s/<会話>/api/* の代わり） ----------
const htmlKeys = new Map<string, string>();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const missing = (code = 'not-found') => json({ error: { code } }, 404);
const hhmm = (t: number) => new Date(t).toTimeString().slice(0, 5);
function api(name: string, q: URLSearchParams): Response {
  if (name === 'env') return json({ lang: loadSettings().lang, theme: 'dark' });
  const s = shown.get(q.get('path') ?? '');
  if (name === 'content') {
    if (!s) return missing();
    // 開いたファイルを見張る（Pleiad の core/pages-routes.mjs の api/preview と同じ。持ち主はページの URL の watchOwner）
    if (s.file) pageWatch.add(SCOPE, s.file, 'file', q.get('watchOwner') || undefined);
    // 版は、画像なら AI が描いた回数とファイルを読み直した回数の和（どちらも増えるだけ。画像の URL の ?v= に使う）。
    // 画像のほかは印を絵に焼き込まず、ページの AI の層に描くので、版はファイルを読み直した回数だけ（描いてもページを作り直さず、スクロールを保つ）
    return json({ id: s.id, name: s.name, title: s.title, coarse: s.coarse, what: s.what, n: s.n, time: hhmm(s.openedAt),
      fetchedAt: s.readAt ?? s.openedAt, size: s.bytes?.length ?? Buffer.byteLength(s.text ?? ''), text: s.text, delimiter: s.delimiter,
      mime: s.mime, version: (s.coarse === 'image' ? s.drawSeq ?? 0 : 0) + (s.rev ?? 0), ai: aiState(s) });
  }
  if (name === 'raw') {
    const raw = s && rawOf(s);
    if (!raw) return missing();
    return new Response(new Uint8Array(raw.body), { headers: { 'content-type': raw.type, 'cache-control': 'no-store' } });
  }
  if (name === 'html-key') {
    if (!s || s.text === undefined) return missing();
    let key = htmlKeys.get(s.id);
    if (!key) { key = randomBytes(12).toString('hex'); htmlKeys.set(s.id, key); }
    return json({ url: `${HTML_ORIGIN}/${key}/${encodeURIComponent(s.name)}` });
  }
  // Markdown の中の相対の画像（Pleiad の api/preview?resource=1）は、AI が見せた文書には元のフォルダーが無いので読めない
  return missing('resource');
}
/** プレビューの中の HTML。画面とは別の origin で、外への読み込みは止める（Pleiad の html-key の CSP と同じ向き） */
function htmlDoc(url: URL): Response {
  const key = url.pathname.split('/')[1] ?? '';
  const id = [...htmlKeys].find(([, k]) => k === key)?.[0];
  const s = id ? shown.get(id) : undefined;
  if (!s || s.text === undefined) return new Response('', { status: 404 });
  // AI の印の受け手を入れる（印は iframe の中の文書に描くので、HTML の中のスクロールに付いて動く）
  return new Response(withMarksScript(s.text, APP_ORIGIN), { headers: {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline' data:; img-src data: blob:; font-src data:; media-src data: blob:; script-src 'unsafe-inline'",
  } });
}

// ---------- 配る（dev は Vite へ素通し、build は out/renderer のファイル） ----------
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.onnx': 'application/octet-stream',
};
async function staticFile(path: string): Promise<Response> {
  if (dev) return net.fetch(`${APP_ORIGIN}${path}`, { bypassCustomProtocolHandlers: true });
  const root = normalize(join(__dirname, '../renderer'));
  const file = normalize(join(root, decodeURIComponent(path)));
  if (!file.startsWith(root + sep)) return new Response('', { status: 404 });
  try {
    return new Response(new Uint8Array(await readFile(file)), { headers: { 'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream' } });
  } catch { return new Response('', { status: 404 }); }
}
async function pdfjsFile(rest: string): Promise<Response> {
  const root = normalize(dirname(createRequire(__filename).resolve('pdfjs-dist/package.json')));
  const file = normalize(join(root, decodeURIComponent(rest)));
  if (!file.startsWith(root + sep)) return new Response('', { status: 404 });
  try {
    return new Response(new Uint8Array(await readFile(file)), { headers: { 'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream' } });
  } catch { return new Response('', { status: 404 }); }
}
/** タブの中のページ。窓のタブの題はページの読み込みの時の題なので、見せるものの名前を入れて配る */
async function pageHtml(id: string): Promise<Response> {
  const res = await staticFile('/pleiad-page.html');
  const s = shown.get(id);
  if (!res.ok || !s) return res;
  const html = (await res.text()).replace(/<title>[^<]*<\/title>/, `<title>${esc(s.title || s.name)} · Albireo</title>`);
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}
async function serve(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (url.origin === HTML_ORIGIN) return htmlDoc(url);
  if (url.origin === APP_ORIGIN) {
    if (url.pathname.startsWith(PAGE_PREFIX)) {
      const rest = url.pathname.slice(PAGE_PREFIX.length);
      if (rest.startsWith('api/')) return api(rest.slice(4), url.searchParams);
      // 読み取り専用ページ（Pleiad の web/pages/index.html に当たる）。相対の資源はページの場所から外して配る
      if (rest === 'file') return pageHtml(url.searchParams.get('path') ?? '');
      return staticFile(`/${rest}${url.search}`);
    }
    // PDF の読み手（Pleiad のサーバーの /_pleiad/vendor/pdfjs/ に当たる。pdfjs-dist をそのまま配る）
    if (url.pathname.startsWith('/_pleiad/vendor/pdfjs/')) return pdfjsFile(url.pathname.slice('/_pleiad/vendor/pdfjs/'.length));
    if (!dev) return staticFile(url.pathname);
  }
  return net.fetch(req, { bypassCustomProtocolHandlers: true });
}

// ---------- Pleiad のプレビューの窓（desktop/preview-windows.cjs） ----------
interface PreviewEntry { active: string | null; id: string; win: BrowserWindow; pinned: boolean; shown: boolean; tabs: { id: string; url: string; title?: string; kind?: string }[] }
interface PreviewWindows {
  attach(): void; start(): void; closeAll(): void;
  open(o: { tabs: { url: string; title?: string }[]; pinned?: boolean }): string | null;
  entries: Map<string, PreviewEntry>;
  _internals: { removeTab(entry: PreviewEntry, id: string): unknown };
}
let windows: PreviewWindows | null = null;
const listeners = new Set<() => void>();
/** 窓のタブが変わった（開いた・閉じた・ピン） */
export const onTabsChange = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };
const changed = () => { for (const fn of listeners) fn(); };

function previewWindows(): PreviewWindows | null {
  if (windows) return windows;
  if (!getMainWindow()) return null;
  // Pleiad の desktop/*.cjs は束ねずに out/main/pleiad/ へ写して読む（electron.vite.config.ts の copyPleiadDesktop）。
  // preview-windows.cjs が自分の隣の preview-window-preload.cjs を窓の preload にするため
  const load = createRequire(__filename);
  const { createPreviewWindows } = load(join(__dirname, 'pleiad/desktop/preview-windows.cjs'));
  const { createWindowTrust } = load(join(__dirname, 'pleiad/desktop/window-trust.cjs'));
  // 右パネルへ入れる（Albireo に無い）: preview-windows.cjs がタブを外した後で、同じタブを窓へ戻す
  ipcMain.on('pleiad:preview-to-panel', (event, tabId) => {
    const entry = [...(windows?.entries.values() ?? [])].find((e) => !e.win.isDestroyed() && e.win.webContents === event.sender);
    const tab = entry?.tabs.find((t) => t.id === tabId);
    if (tab) setImmediate(() => { windows?.open({ tabs: [{ url: tab.url, title: tab.title }] }); changed(); });
  });
  windows = createPreviewWindows({
    BrowserWindow: process.platform === 'win32' || process.platform === 'darwin' ? previewWindowClass(BrowserWindow, process.platform, raisePreview) : BrowserWindow,
    WebContentsView, screen, ipcMain, nativeTheme, session, trust: trackPreviewWindowTrust(createWindowTrust()),
    getMain: getMainWindow, origin: () => APP_ORIGIN, external: (url: string) => void shell.openExternal(url),
    log: (m: string) => console.warn('[preview]', m),
  }) as PreviewWindows;
  windows.attach();
  for (const ch of ['pleiad:preview-tab-closed', 'pleiad:preview-pin', 'pleiad:preview-ready']) ipcMain.on(ch, () => setImmediate(changed));
  windows.start();
  return windows;
}

/** 窓にタブを出す（Pleiad と同じく、ピン無しの窓へ足す。同じものは前に出す） */
export function showTab(s: Shown): boolean {
  if (focusContent(s.id) !== 'missing') return true;
  const w = previewWindows();
  const ok = !!w?.open({ tabs: [{ url: tabUrl(s.id), title: s.title || s.name }] });
  changed();
  return ok;
}
export function focusContent(id: string) {
  return focusTab(windows?.entries.values() ?? [], tabUrl(id));
}

/** 今タブに出ている id と、ピンの窓に入っているか */
export function openTabs(): Map<string, { pinned: boolean }> {
  const out = new Map<string, { pinned: boolean }>();
  for (const e of windows?.entries.values() ?? []) {
    if (e.win.isDestroyed() || !e.shown) continue;
    for (const t of e.tabs) { const id = idOfUrl(t.url); if (id) out.set(id, { pinned: e.pinned }); }
  }
  return out;
}
/** タブを閉じる（窓が空になれば窓も閉じる） */
export function closeTab(id: string): void {
  for (const e of windows?.entries.values() ?? []) {
    if (e.win.isDestroyed()) continue;
    for (const t of [...e.tabs]) if (idOfUrl(t.url) === id) windows!._internals.removeTab(e, t.id);
    if (e.shown && !e.tabs.length) e.win.close();
  }
  changed();
}
export function closeAllWindows(): void { windows?.closeAll(); }

// ---------- 送る口（Pleiad の chat-delivery.mjs の送り方） ----------
let notes: ContentNotes | null = null;
type SendReq = AgentInvoke['agent:send']['req'];
const IMAGE = /\.(png|jpe?g|gif|webp|bmp)$/i;
/** 送った絵を残す所。記録（thread.jsonl）が絵を指すので、tmp ではなく userData に置く（承認済みモック 05-annotation の 05-3） */
export const sentDir = () => join(app.getPath('userData'), 'attachments');
/** 主の窓へ、この頼みで送った絵を知らせる（頼みの行の縮み絵。無ければ空で、前の縮み絵を下げる。05-2） */
function sentNotice(pictures: SentPicture[]) {
  const m = getMainWindow();
  if (m && !m.isDestroyed()) sendTo(m, 'content:sent', { pictures });
}
/** 人が外のアプリの上に描いた絵（画面の一時ホワイトボード。src/main/computer/overlay.ts が board-link.ts を通して置く） */
let desktopDraft: DesktopDraftPicture | null = null;
/** 絵の鍵（コンテンツの窓の絵の chat:<窓の id>:image:<番号> と分ける） */
export const DESKTOP_PICTURE_ID = 'screen:desktop';
/** 人が画面に描いた絵を次の送信に添える（null で取り下げ） */
export function setDesktopDraftPicture(pic: DesktopDraftPicture | null): void {
  desktopDraft = pic;
}
/** 画面メモを添えたと AI に伝える 1 行。人のコメントの札は、絵が読めなくても伝わるよう文字でも足す */
export const desktopNote = (lang: string, comments: string[] = []) => {
  const base = lang === 'en'
    ? '[Screen memo: the attached picture is the person\'s screen with what they drew on it'
    : '［画面メモ：添付の絵は、人が自分の画面に描き込んだもの';
  const list = comments.map((c) => c.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (!list.length) return `${base}${lang === 'en' ? ']' : '］'}`;
  return lang === 'en'
    ? `${base}. Comments: ${list.map((c) => `"${c}"`).join(' / ')}]`
    : `${base}。コメント: ${list.map((c) => `「${c}」`).join(' / ')}］`;
};
/** コンテンツの窓の下書きに、画面の絵を足す（どちらも無ければ null） */
export function mergeDesktop(n: ContentNotes | null, desk: DesktopDraftPicture | null): ContentNotes | null {
  const real = n && (n.notes.length > 0 || n.pictures.length > 0) ? n : null;
  if (!desk) return real;
  return {
    notes: real?.notes ?? [],
    pictures: [...(real?.pictures ?? []), { id: DESKTOP_PICTURE_ID, name: desk.name, png: desk.png, ...(desk.thumb ? { thumb: desk.thumb } : {}), commentIds: [] }],
    sent: real?.sent ?? { token: 0 },
  };
}
function withNotes(req: SendReq): { req: SendReq; after: () => void } {
  const real = notes && (notes.notes.length > 0 || notes.pictures.length > 0);
  const desk = desktopDraft;
  const n = mergeDesktop(notes, desk);
  if (!n) {
    return { req, after: () => sentNotice([]) };
  }
  const dir = sentDir();
  mkdirSync(dir, { recursive: true });
  const sent: SentPicture[] = [];
  let images = (req.attachments ?? []).filter((p) => IMAGE.test(p)).length;
  const attached = new Map<string, number>();
  const paths: string[] = [];
  for (const pic of n.pictures) {
    // 名前は <窓の id>-<数>.png（src/main/agents/tool-selection.ts がこの形から、印を返す窓を AI に伝える）
    const cid = pic.id === DESKTOP_PICTURE_ID ? 'screen' : /^chat:(c\d+):/.exec(pic.id)?.[1] ?? 'c0';
    const path = join(dir, `${cid}-${Date.now()}${paths.length}.png`);
    writeFileSync(path, pic.png);
    paths.push(path);
    const thumb = Buffer.from(pic.thumb ?? pic.png).toString('base64');
    sent.push({ path, name: pic.name, thumb: `data:image/png;base64,${thumb}`, comments: pic.commentIds.length });
    images++;
    for (const id of pic.commentIds) attached.set(id, images);
  }
  const lang = loadSettings().lang;
  const withComments = (body: string) => commentMessage(body, n.notes, lang, (attached.size ? attached : null) as never) // comment-text.mjs の既定値 null から型が絞られるため;
  const text = desk ? (body: string) => `${withComments(body)}\n\n${desktopNote(lang, desk.comments ?? [])}` : withComments;
  notes = null;
  desktopDraft = null;
  return {
    req: { ...req, text: text(req.text), attachments: [...(req.attachments ?? []), ...paths] },
    after: () => {
      const m = getMainWindow();
      if (real && m && !m.isDestroyed()) sendTo(m, 'content:notesSent', n.sent);
      // 画面に残した人の線を消す（送った絵は頼みの行の縮み絵から開き直せる）
      if (desk) desktopDraftSent();
      sentNotice(sent);
    },
  };
}
/** sendTurn と同じ。コメントと書き込みの下書きがあれば足して送り、送った分を消す（文字・声の両方の頼みがここを通る） */
export function sendWithNotes(req: SendReq): AgentInvoke['agent:send']['res'] {
  logCrash('turn.input', { voice: req.via === 'voice' });
  const { req: full, after } = withNotes(req);
  const res = sendTurn(full);
  after();
  return res;
}
/** 確かめ用（tests/e2e/flow-content.mjs）: 送るときに足すもの（本文と添付）を、送らず消さずに返す */
export function peekSend(text: string): SendReq {
  const keep = notes, desk = desktopDraft;
  const { req } = withNotes({ text, via: 'text' });
  notes = keep; desktopDraft = desk;
  return req;
}
/** 確かめ用: 窓とタブの様子 */
export function windowsSummary() {
  return [...(windows?.entries.values() ?? [])].filter((e) => !e.win.isDestroyed() && e.shown)
    .map((e) => ({ id: e.id, pinned: e.pinned, active: (e as PreviewEntry & { active?: string }).active, tabs: e.tabs.map((t) => ({ id: t.id, title: t.title, url: t.url })) }));
}
export const hasNotes = () => (!!notes && (notes.notes.length > 0 || notes.pictures.length > 0)) || !!desktopDraft;

export function registerPleiadHost(): void {
  protocol.handle('http', serve);
  // 終わるときは見張りを全部畳む（Pleiad の core/server.mjs の終わりの pageWatch.close() と同じ）
  app.on('will-quit', () => pageWatch.close());
  // OS の枠で窓ごと閉じたときも、タブの一覧が変わったと知らせる
  app.on('browser-window-created', (_e, w) => {
    w.once('closed', () => setImmediate(changed));
    // Pleiad の desktop/main.cjs と同じく、主の窓の読み込みが終わったら窓の管理を始める（隠した窓を 1 枚先に作る）
    w.webContents.once('did-finish-load', () => {
      if (w === getMainWindow() && !process.env['ALBIREO_SMOKE_DIR']) previewWindows();
    });
  });
  linkDesktopDraft(setDesktopDraftPicture);
  handle('content:notes', (n) => { notes = n; });
  handle('content:send', (req) => sendWithNotes(req));
  handle('content:reveal', ({ id }) => { const s = shown.get(id); if (s) showTab(s); });
}
