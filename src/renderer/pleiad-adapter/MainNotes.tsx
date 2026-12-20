// 主の窓（入力欄のある窓）で、Pleiad のプレビューのコメントの束（CommentTray）と、送る下書きを受け持つアダプター。
// Pleiad では web/composer/main-composer.mjs が入力欄の上に束を付け、web/composer/chat-delivery.mjs が送る時に
// コメントと書き込みを写して本文と添付に足す。Albireo の送る口は main（src/main/content/pleiad-host.ts の sendWithNotes）なので、
// ここは下書きが変わるたびに、Pleiad と同じ材料（コメントの列・印を描いた PNG・送った後に消す分）を main へ写しておく。
// 主の窓は窓・ページと同じ origin で読み込まれる（BroadcastChannel で下書きを写し合うため）。
import '../../pleiad/web/tokens.css';
// Pleiad のメインの画面と同じく、束の見た目（preview.css の .pv-c-atom など）とボタン（controls/base.css の .btn）を読む
import '../../pleiad/web/controls/base.css';
import '../../pleiad/web/ui/preview/preview.css';
import './tokens.pleiad-map.css';
import { useEffect, useState } from 'react';
import { annotatePictures, parseChatId, picturePlan } from '../../pleiad/web/chat-annotations.mjs';
import { setLanguage } from '../../pleiad/web/i18n.mjs';
import { CommentTray } from '../../pleiad/web/ui/preview/CommentTray';
import { commentsGet, commentsRemoveIds, commentsWatch, type PvComment } from '../../pleiad/web/ui/preview/comments';
import { inkClearSent, inkSnapshot, inkWatch, type InkSnapshot } from '../../pleiad/web/ui/preview/ink';
import { createDraftSync } from './draft-sync';
import { CONTENT_CHANNEL, PAGE_PREFIX, SCOPE } from './scope';

const bridge = window.albireo;

/** 送るコメントがあるか（入力欄が空でもコメントだけで送れる。Pleiad と同じ） */
export const previewCount = () => commentsGet(SCOPE).length;
export const watchPreviewCount = (update: () => void) => commentsWatch(update);

/** 絵の鍵（chat:<窓の id>:image:<番号>）から、印を描く元の絵を読む（同じ origin なので canvas は汚れない） */
async function loadPictures(ids: string[]) {
  const found = new Map<string, HTMLImageElement>();
  await Promise.all(ids.map(async (id) => {
    const cid = parseChatId(id)?.at;
    if (!cid) return;
    const img = new Image();
    img.src = `${PAGE_PREFIX}api/raw?path=${encodeURIComponent(cid)}&t=${Date.now()}`;
    try { await img.decode(); found.set(id, img); } catch { /* 読めない絵は入れない（文だけを送る） */ }
  }));
  return found;
}

// ---------- 縮み絵（承認済みモック 05-annotation の 05-4：線の周りを切り出す） ----------
// 線とコメントの番号の印は、焼き込んだ絵と元の絵の違う所にある。違う所を囲む枠に余白を足し、元の絵の縦横比に広げて切り出す。
// 違いを探すのは縮めた絵で（大きな画面写しでも軽く）、切り出すのは焼き込んだ絵から
const DIFF_EDGE = 320; // 違いを探す絵の長い辺（px）
const DIFF_LEVEL = 96; // 違うと見る色の差（RGB の差の和）
const PAD = 0.6; // 枠の周りに足す余白（枠の大きさに対する割合）
const MIN_SHARE = 0.35; // 小さな印でも、周りが分かるように元の絵の幅のこの割合までは入れる
const THUMB_HEIGHT = 176; // 縮み絵の高さ（px。頼みの行の高さ 44 の 4 倍。200% の画面でも粗く見えない）
async function cropThumb(original: HTMLImageElement, annotated: Blob, width: number, height: number): Promise<Uint8Array | undefined> {
  const drawn = await createImageBitmap(annotated);
  try {
    const k = Math.min(1, DIFF_EDGE / Math.max(width, height));
    const w = Math.max(1, Math.round(width * k)), h = Math.max(1, Math.round(height * k));
    const pixels = (src: CanvasImageSource) => {
      const c = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
      c.drawImage(src, 0, 0, w, h);
      return c.getImageData(0, 0, w, h).data;
    };
    const a = pixels(original), b = pixels(drawn);
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!) < DIFF_LEVEL) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    // 違いが無い（コメントだけで印が描けなかったなど）ときは絵全体
    let [cx, cy, cw, ch] = x1 < 0 ? [0, 0, w, h] : [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
    const pw = cw * (1 + PAD), ph = ch * (1 + PAD);
    // 元の絵の縦横比に広げる（頼みの行で、絵ごとに形が変わらないように）
    const ratio = w / h;
    const fw = Math.min(w, Math.max(pw, ph * ratio, w * MIN_SHARE)), fh = Math.min(h, fw / ratio);
    cx = Math.min(Math.max(0, cx + cw / 2 - fw / 2), w - fw);
    cy = Math.min(Math.max(0, cy + ch / 2 - fh / 2), h - fh);
    const out = new OffscreenCanvas(Math.max(1, Math.round(THUMB_HEIGHT * fw / fh)), THUMB_HEIGHT);
    const ctx = out.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(drawn, cx / k, cy / k, fw / k, fh / k, 0, 0, out.width, out.height);
    return new Uint8Array(await (await out.convertToBlob({ type: 'image/png' })).arrayBuffer());
  } finally { drawn.close(); }
}

let seq = 0;
/** main へ写した下書きの写し（番号 → コメントの id とえんぴつの書き込み）。送った番号が戻ったら、その写しの分だけ消す */
const snapshots = new Map<number, { ids: Set<string>; ink: InkSnapshot }>();
/** 今の下書きを main へ写す（Pleiad の previewComments.snapshot と annotatePictures） */
async function publish() {
  const mine = ++seq;
  const notes = commentsGet(SCOPE);
  const ink = inkSnapshot(SCOPE);
  // chat-annotations.mjs の JSDoc の無い既定値（ink = null）から型が null に絞られるので、Map を渡すために型を外す
  const plans = picturePlan(notes, ink as never, SCOPE);
  const imgs = await loadPictures(plans.map((p) => p.id));
  // 書き込みと印の色は img から見た CSS 変数で決まる（chat-annotations.mjs の resolve）。Pleiad では会話の中の img なので、ここでも文書に入れておく
  const holder = document.createElement('div');
  holder.hidden = true;
  holder.append(...imgs.values());
  document.body.append(holder);
  const pictures = plans.length ? await annotatePictures({
    scope: SCOPE, notes, ink: ink as never, locale: document.documentElement.lang === 'en' ? 'en' : 'ja', root: document,
    findItem: (id: string) => imgs.get(id) ?? null,
  }).finally(() => holder.remove()) : [];
  if (mine !== seq) return;
  const png = await Promise.all(pictures.map(async (p) => new Uint8Array(await p.blob.arrayBuffer())));
  const thumbs = await Promise.all(pictures.map((p) => {
    const img = imgs.get(p.id);
    return img ? cropThumb(img, p.blob, p.width, p.height).catch(() => undefined) : undefined;
  }));
  if (mine !== seq) return;
  snapshots.set(mine, { ids: new Set(notes.map((c) => c.id)), ink });
  for (const k of snapshots.keys()) if (k < mine - 20) snapshots.delete(k);
  try {
    await bridge.invoke('content:notes', {
      notes: notes.map(({ thumb: _thumb, ...rest }: PvComment) => rest as Record<string, unknown>),
      pictures: pictures.map((p, i) => ({ id: p.id, name: p.name, png: png[i]!, ...(thumbs[i] ? { thumb: thumbs[i] } : {}), commentIds: p.commentIds })),
      sent: { token: mine },
    });
  } catch (error) {
    // main へ届かなかった写しは、送ったときの消す印に使わない
    snapshots.delete(mine);
    throw error;
  }
}

const draftSync = createDraftSync(publish);

/** 入力欄の上のコメントの束。押すとそのタブを窓で前に出す（Pleiad の「会話の中の元の要素から開き直す」） */
export function MainNotes() {
  const [ready, setReady] = useState(false);
  useEffect(() => { void setLanguage(document.documentElement.lang || 'ja').then(() => setReady(true)); }, []);
  useEffect(() => {
    const offC = commentsWatch(draftSync.schedule);
    const offI = inkWatch(draftSync.schedule);
    const offSent = bridge.on('content:notesSent', ({ token }) => {
      // Pleiad の previewComments.clearSent と同じ（送った分だけ消す。送っている間に足した分は残す）
      const sent = snapshots.get(token);
      if (!sent) return;
      snapshots.delete(token);
      commentsRemoveIds(SCOPE, sent.ids);
      inkClearSent(SCOPE, sent.ink);
    });
    const channel = new BroadcastChannel(CONTENT_CHANNEL);
    const offChanged = bridge.on('content:changed', ({ id }) => { channel.postMessage({ type: 'changed', id }); draftSync.schedule(); });
    draftSync.start();
    return () => { offC(); offI(); offSent(); offChanged(); draftSync.stop(); channel.close(); };
  }, []);
  if (!ready) return null;
  return <CommentTray scope={SCOPE} onOpen={(c) => {
    const cid = parseChatId(c.file)?.at;
    if (cid) void bridge.invoke('content:reveal', { id: cid });
  }} />;
}
