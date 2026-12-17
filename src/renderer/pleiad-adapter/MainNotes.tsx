// 主の窓（入力欄のある窓）で、Pleiad のプレビューのコメントの束（CommentTray）と、送る下書きを受け持つアダプター。
// Pleiad では web/composer/main-composer.mjs が入力欄の上に束を付け、web/composer/chat-delivery.mjs が送る時に
// コメントと書き込みを写して本文と添付に足す。Albireo の送る口は main（src/main/content/pleiad-host.ts の sendWithNotes）なので、
// ここは下書きが変わるたびに、Pleiad と同じ材料（コメントの列・印を描いた PNG・送った後に消す分）を main へ写しておく。
// 主の窓は窓・ページと同じ origin で読み込まれる（BroadcastChannel で下書きを写し合うため）。
import '../../pleiad/web/tokens.css';
import './tokens.pleiad-map.css';
import { useEffect, useState } from 'react';
import { annotatePictures, parseChatId, picturePlan } from '../../pleiad/web/chat-annotations.mjs';
import { setLanguage } from '../../pleiad/web/i18n.mjs';
import { CommentTray } from '../../pleiad/web/ui/preview/CommentTray';
import { commentsGet, commentsRemoveIds, commentsWatch, type PvComment } from '../../pleiad/web/ui/preview/comments';
import { inkClearSent, inkSnapshot, inkWatch, type InkItem } from '../../pleiad/web/ui/preview/ink';
import { CONTENT_CHANNEL, PAGE_PREFIX, SCOPE } from './scope';

const bridge = window.albireo;

/** 送るコメントがあるか（入力欄が空でもコメントだけで送れる。Pleiad と同じ） */
export const hasPreviewNotes = () => commentsGet(SCOPE).length > 0;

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

let seq = 0;
/** 今の下書きを main へ写す（Pleiad の previewComments.snapshot と annotatePictures） */
async function publish() {
  const mine = ++seq;
  const notes = commentsGet(SCOPE);
  const ink = inkSnapshot(SCOPE);
  // chat-annotations.mjs の JSDoc の無い既定値（ink = null）から型が null に絞られるので、Map を渡すために型を外す
  const plans = picturePlan(notes, ink as never, SCOPE);
  const imgs = await loadPictures(plans.map((p) => p.id));
  const pictures = plans.length ? await annotatePictures({
    scope: SCOPE, notes, ink: ink as never, locale: document.documentElement.lang === 'en' ? 'en' : 'ja', root: document,
    findItem: (id: string) => imgs.get(id) ?? null,
  }) : [];
  if (mine !== seq) return;
  const png = await Promise.all(pictures.map(async (p) => new Uint8Array(await p.blob.arrayBuffer())));
  if (mine !== seq) return;
  await bridge.invoke('content:notes', {
    notes: notes.map(({ thumb: _thumb, ...rest }: PvComment) => rest as Record<string, unknown>),
    pictures: pictures.map((p, i) => ({ id: p.id, name: p.name, png: png[i]!, commentIds: p.commentIds })),
    sent: { ids: notes.map((c) => c.id), ink: [...ink.entries()] },
  });
}

let timer: ReturnType<typeof setTimeout> | undefined;
const schedule = () => { clearTimeout(timer); timer = setTimeout(() => { void publish().catch(() => undefined); }, 150); };

/** 入力欄の上のコメントの束。押すとそのタブを窓で前に出す（Pleiad の「会話の中の元の要素から開き直す」） */
export function MainNotes() {
  const [ready, setReady] = useState(false);
  useEffect(() => { void setLanguage(document.documentElement.lang || 'ja').then(() => setReady(true)); }, []);
  useEffect(() => {
    const offC = commentsWatch(schedule);
    const offI = inkWatch(schedule);
    const offSent = bridge.on('content:notesSent', (sent) => {
      commentsRemoveIds(SCOPE, new Set(sent.ids));
      inkClearSent(SCOPE, new Map(sent.ink as [string, InkItem[]][]));
    });
    const channel = new BroadcastChannel(CONTENT_CHANNEL);
    const offChanged = bridge.on('content:changed', ({ id }) => { channel.postMessage({ type: 'changed', id }); schedule(); });
    schedule();
    return () => { offC(); offI(); offSent(); offChanged(); channel.close(); };
  }, []);
  if (!ready) return null;
  return <CommentTray scope={SCOPE} onOpen={(c) => {
    const cid = parseChatId(c.file)?.at;
    if (cid) void bridge.invoke('content:reveal', { id: cid });
  }} />;
}
