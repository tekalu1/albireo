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
import type { ContentKind, ContentMark, ContentNotes, SentPicture } from '@shared/content';
import { createPageWatch } from '../../pleiad/core/page-watch.mjs';
import { commentMessage } from '../../pleiad/web/comment-text.mjs';
import { isTurnRunning, sendTurn } from '../agents';
import { takePending } from '../attach';
import { withAttachPrelude } from '../attach/compose';
import { handle, sendTo } from '../ipc/handle';
import { loadSettings } from '../store/settings';
import { getMainWindow } from '../windows/main-window';
import { APP_ORIGIN, HTML_ORIGIN } from './origin';
import { sentDir } from './sent-dir';

export { APP_ORIGIN, sentDir };

const dev = process.env['ELECTRON_RENDERER_URL'];
/** 会話の鍵。Albireo の会話は 1 つ */
export const SCOPE = 'albireo';
const PAGE_PREFIX = `/_pleiad/s/${SCOPE}/`;

// ---------- 見せているもの ----------
/** Pleiad の web/ui/preview/comments.ts の ChatRef の what */
type What = 'image' | 'doc' | 'html' | 'code';
export interface Shown {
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
  marks?: ContentMark[];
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

// ---------- AI の印を画像に描き込む（SVG で包む） ----------
const MARK_COLOR = '#e5484d';
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
function markedSvg(s: Shown): string {
  const W = s.w!, H = s.h!;
  const px = (v: number | undefined, d: number) => (v === undefined ? 0 : Math.abs(v) <= 1 ? v * d : v);
  const sw = Math.max(3, Math.round(Math.max(W, H) / 300));
  const r = Math.max(11, Math.round(Math.max(W, H) / 70));
  const stroke = `stroke="${MARK_COLOR}" stroke-width="${sw}" fill="none" stroke-linecap="round" stroke-linejoin="round"`;
  const parts: string[] = [];
  (s.marks ?? []).forEach((m, i) => {
    const x = px(m.x, W), y = px(m.y, H), w = px(m.w, W), h = px(m.h, H), x2 = px(m.x2, W), y2 = px(m.y2, H);
    if (m.shape === 'rect') parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${sw}" ${stroke}/>`);
    else if (m.shape === 'circle') parts.push(`<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${Math.max(w / 2, sw)}" ry="${Math.max(h / 2, sw)}" ${stroke}/>`);
    else if (m.shape === 'underline') parts.push(`<line x1="${x}" y1="${y + h}" x2="${x + w}" y2="${y + h}" ${stroke}/>`);
    else {
      parts.push(`<line x1="${x}" y1="${y}" x2="${x2}" y2="${y2}" ${stroke}/>`);
      if (m.shape === 'arrow') {
        const a = Math.atan2(y2 - y, x2 - x), k = sw * 5;
        const p = (d: number) => `${x2 - k * Math.cos(a + d)},${y2 - k * Math.sin(a + d)}`;
        parts.push(`<polyline points="${p(0.5)} ${x2},${y2} ${p(-0.5)}" ${stroke}/>`);
      }
    }
    const font = Math.round(r * 1.1);
    parts.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${MARK_COLOR}" stroke="#fff" stroke-width="${Math.max(2, sw / 2)}"/>`,
      `<text x="${x}" y="${y}" fill="#fff" font-family="sans-serif" font-weight="700" font-size="${font}" text-anchor="middle" dominant-baseline="central">${i + 1}</text>`);
    if (m.label) parts.push(`<text x="${x + r * 1.4}" y="${y}" fill="${MARK_COLOR}" stroke="#fff" stroke-width="${Math.max(3, sw)}" paint-order="stroke" font-family="sans-serif" font-weight="700" font-size="${font}" dominant-baseline="central">${esc(m.label.slice(0, 80))}</text>`);
  });
  const href = `data:${s.mime};base64,${s.bytes!.toString('base64')}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><image href="${href}" width="${W}" height="${H}"/>${parts.join('')}</svg>`;
}
/** 画像のバイト列（AI の印があれば描き込んだ SVG。px の分からない画像には描けない） */
function rawOf(s: Shown): { body: Buffer; type: string } | null {
  if (s.bytes) {
    if (s.coarse === 'image' && s.marks?.length && s.w && s.h) return { body: Buffer.from(markedSvg(s)), type: 'image/svg+xml' };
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
    for (const frame of tabFrames(s.id)) {
      frame.executeJavaScript(`window.dispatchEvent(new CustomEvent('pleiad:page-command',{detail:${JSON.stringify({ type: 'changed' })}}))`)
        .catch(() => { /* タブは既に無い・まだページを読んでいない */ });
    }
  }
}

// ---------- ページの API（Pleiad のサーバーの /_pleiad/s/<会話>/api/* の代わり） ----------
const htmlKeys = new Map<string, string>();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const missing = (code = 'not-found') => json({ error: { code } }, 404);
const hhmm = (t: number) => new Date(t).toTimeString().slice(0, 5);
function theme(): string {
  const t = loadSettings().theme;
  return t === 'system' ? 'auto' : t;
}
function api(name: string, q: URLSearchParams): Response {
  if (name === 'env') return json({ lang: loadSettings().lang, theme: theme() });
  const s = shown.get(q.get('path') ?? '');
  if (name === 'content') {
    if (!s) return missing();
    // 開いたファイルを見張る（Pleiad の core/pages-routes.mjs の api/preview と同じ。持ち主はページの URL の watchOwner）
    if (s.file) pageWatch.add(SCOPE, s.file, 'file', q.get('watchOwner') || undefined);
    // 版は AI の印の数とファイルを読み直した回数の和（どちらも増えるだけなので、どちらが変わっても版が変わる。画像の URL の ?v= に使う）
    return json({ id: s.id, name: s.name, title: s.title, coarse: s.coarse, what: s.what, n: s.n, time: hhmm(s.openedAt),
      fetchedAt: s.readAt ?? s.openedAt, size: s.bytes?.length ?? Buffer.byteLength(s.text ?? ''), text: s.text, delimiter: s.delimiter,
      mime: s.mime, version: (s.marks?.length ?? 0) + (s.rev ?? 0) });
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
  return new Response(s.text, { headers: {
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
interface PreviewEntry { id: string; win: BrowserWindow; pinned: boolean; shown: boolean; tabs: { id: string; url: string; title?: string; kind?: string }[] }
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
    BrowserWindow, WebContentsView, screen, ipcMain, nativeTheme, session, trust: createWindowTrust(),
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
  const w = previewWindows();
  const ok = !!w?.open({ tabs: [{ url: tabUrl(s.id), title: s.title || s.name }] });
  changed();
  return ok;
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
/** 言い足し（replaceLast）で同じ頼みを送り直すとき、前に付けたものを付け直す */
let lastUsed: { text: (body: string) => string; paths: string[]; sent: SentPicture[] } | null = null;
type SendReq = AgentInvoke['agent:send']['req'];
const IMAGE = /\.(png|jpe?g|gif|webp|bmp)$/i;
/** 主の窓へ、この頼みで送った絵を知らせる（頼みの行の縮み絵。無ければ空で、前の縮み絵を下げる。05-2） */
function sentNotice(pictures: SentPicture[]) {
  const m = getMainWindow();
  if (m && !m.isDestroyed()) sendTo(m, 'content:sent', { pictures });
}
/**
 * プレビューのコメントと書き込みの下書き、それに星へドロップした添付（src/main/attach）を足す。
 * dropped は pending を used に移すので、確かめ（peekSend）は consume=false で呼ぶ
 */
function withNotes(req: SendReq, consume = true): { req: SendReq; after: () => void } {
  const n = notes;
  // 新しい頼みなら前の頼みの惑星を手放す（作業中に足す頼み・言い足しは同じ回なので残す）
  const dropped = consume ? takePending(!req.replaceLast && !isTurnRunning()) : null;
  const prelude = dropped?.prelude ?? '';
  const droppedSent = dropped?.sent ?? [];
  const base: SendReq = { ...req, attachments: [...(req.attachments ?? []), ...(dropped?.images ?? [])] };
  if (!n || (!n.notes.length && !n.pictures.length)) {
    if (req.replaceLast && lastUsed) {
      const used = lastUsed;
      const text = (body: string) => withAttachPrelude(used.text(body), prelude);
      const sent = [...used.sent, ...droppedSent];
      if (dropped) lastUsed = { text, paths: [...used.paths, ...dropped.images], sent };
      return { req: { ...base, text: text(base.text), attachments: [...(base.attachments ?? []), ...used.paths] }, after: () => sentNotice(sent) };
    }
    if (!dropped) { lastUsed = null; return { req: base, after: () => sentNotice([]) }; }
    const text = (body: string) => withAttachPrelude(body, prelude);
    lastUsed = { text, paths: dropped.images, sent: droppedSent };
    return { req: { ...base, text: text(base.text) }, after: () => sentNotice(droppedSent) };
  }
  const dir = sentDir();
  mkdirSync(dir, { recursive: true });
  const sent: SentPicture[] = [...droppedSent];
  let images = (base.attachments ?? []).filter((p) => IMAGE.test(p)).length;
  const attached = new Map<string, number>();
  const paths: string[] = [];
  for (const pic of n.pictures) {
    // 名前は <窓の id>-<数>.png（src/main/agents/tool-selection.ts がこの形から、印を返す窓を AI に伝える）
    const cid = /^chat:(c\d+):/.exec(pic.id)?.[1] ?? 'c0';
    const path = join(dir, `${cid}-${Date.now()}${paths.length}.png`);
    writeFileSync(path, pic.png);
    paths.push(path);
    const thumb = Buffer.from(pic.thumb ?? pic.png).toString('base64');
    sent.push({ path, name: pic.name, thumb: `data:image/png;base64,${thumb}`, comments: pic.commentIds.length });
    images++;
    for (const id of pic.commentIds) attached.set(id, images);
  }
  const lang = loadSettings().lang;
  const text = (body: string) => withAttachPrelude(commentMessage(body, n.notes, lang, (attached.size ? attached : null) as never), prelude); // comment-text.mjs の既定値 null から型が絞られるため;
  lastUsed = { text, paths: [...(dropped?.images ?? []), ...paths], sent };
  notes = null;
  return {
    req: { ...base, text: text(base.text), attachments: [...(base.attachments ?? []), ...paths] },
    after: () => { const m = getMainWindow(); if (m && !m.isDestroyed()) sendTo(m, 'content:notesSent', n.sent); sentNotice(sent); },
  };
}
/** sendTurn と同じ。コメントと書き込みの下書きがあれば足して送り、送った分を消す（文字・声の両方の頼みがここを通る） */
export function sendWithNotes(req: SendReq): AgentInvoke['agent:send']['res'] {
  const { req: full, after } = withNotes(req);
  const res = sendTurn(full);
  after();
  return res;
}
/** 確かめ用（tests/e2e/flow-content.mjs）: 送るときに足すもの（本文と添付）を、送らず消さずに返す */
export function peekSend(text: string): SendReq {
  const keep = notes, used = lastUsed;
  const { req } = withNotes({ text, via: 'text' }, false);
  notes = keep; lastUsed = used;
  return req;
}
/** 確かめ用: 窓とタブの様子 */
export function windowsSummary() {
  return [...(windows?.entries.values() ?? [])].filter((e) => !e.win.isDestroyed() && e.shown)
    .map((e) => ({ id: e.id, pinned: e.pinned, active: (e as PreviewEntry & { active?: string }).active, tabs: e.tabs.map((t) => ({ id: t.id, title: t.title, url: t.url })) }));
}
export const hasNotes = () => !!notes && (notes.notes.length > 0 || notes.pictures.length > 0);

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
  handle('content:notes', (n) => { notes = n; });
  handle('content:send', (req) => sendWithNotes(req));
  handle('content:reveal', ({ id }) => { const s = shown.get(id); if (s) showTab(s); });
}
