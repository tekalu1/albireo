// プレビューの窓のタブの中身（AI が見せたもの 1 つ）。Pleiad の web/ui/read-only-pages/entry.tsx（ReadOnlyPage の file）と
// FilePage.tsx（FilePreview）に当たる、Albireo 用のつなぎ。描くのは Pleiad の Preview そのもの（src/pleiad の写し）で、ここは
// 中身を読んで PreviewFile と PreviewHost を作るだけ。
// Pleiad との違い（Pleiad にしか無いものの代わり）:
//  - 中身は Pleiad のサーバーの api/preview の代わりに、main（src/main/content/pleiad-host.ts）の api/content と api/raw から読む。
//  - AI が見せたものはパスの無いもの（Pleiad の「回答の中の画像・文書」、ChatRef）として描く（Pleiad の side-tools/ImageLightbox.tsx の形）。
//    そうすると、画像に書いた線とコメントは Pleiad と同じく印を描き込んだ PNG になって AI に届く（chat-annotations.mjs）。
//  - コメントの道具は、束（CommentTray）がある所でだけ出す（Pleiad の bridge.mjs の previewComments）。Albireo は主の窓にいつも束があるので出す。
//  - AI の印とステップ解説の札は、Pleiad の書き込みとは別の読むだけの層（./AiLayer.tsx）に描く。印は api/content の ai と、
//    main が直に届ける pleiad:page-command の ai-marks で受け、ページを作り直さない（人のスクロールの位置を保つ）。
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ContentAiState } from '@shared/content';
import { markdownContent, parseTable } from '../../pleiad/web/file-preview-content.mjs';
import { t } from '../../pleiad/web/i18n.mjs';
import { api, date, initializeEnv, previewWindow, query, reportPageState, reportPageView, sendWindowAction, size, text, watchWindow } from '../../pleiad/web/pages/bridge.mjs';
import { readPdf } from '../../pleiad/web/pages/media.mjs';
import { Button } from '../../pleiad/web/ui/components/Button';
import { DelayedWait } from '../../pleiad/web/ui/components/DelayedWait';
import type { PreviewWindow as PreviewWindowControls } from '../../pleiad/web/ui/preview/Head';
import type { ChatRef } from '../../pleiad/web/ui/preview/comments';
import { kindOf } from '../../pleiad/web/ui/preview/kinds';
import { Preview, type PreviewFile, type PreviewHandle, type PreviewHost } from '../../pleiad/web/ui/preview/Preview';
import { HtmlFrame } from '../../pleiad/web/ui/read-only-pages/Media';
import type { PageFile } from '../../pleiad/web/ui/read-only-pages/model';
import type { SideToolsTranslation } from '../../pleiad/web/ui/side-tools/translations';
import { AiLayer } from './AiLayer';
import { CONTENT_CHANNEL, SCOPE } from './scope';

/** main の api/content の形（src/main/content/pleiad-host.ts） */
type Content = {
  id: string; name: string; title: string; coarse: string; what: ChatRef['what']; n: number; time: string;
  fetchedAt: number; size: number; text?: string; delimiter?: string; mime?: string; version: number;
  /** AI の層の中身（印・ステップ） */
  ai?: ContentAiState;
};
/** 新しいほう（seq の大きいほう）の AI の層を残す（main からの直の知らせと、読み直しの両方で届くため） */
const newer = (prev: ContentAiState | null, next: ContentAiState | undefined) => (!next || (prev && prev.seq > next.seq) ? prev : next);

const translate: SideToolsTranslation = (key, options) => {
  if (key === 'filePreview.source.truncated') return text('sourceLimit', { ...options, from:options?.start, to:options?.end });
  if (key === 'filePreview.table.truncated') return text('tableLimit');
  return String(t(key, options));
};
/** Markdown の中の相対の資源は読まない（AI が見せた文書には元のフォルダーが無い。Pleiad の ImageLightbox の noAsset と同じ） */
const noAsset = () => Promise.reject(new Error('resource'));

const id = query.get('path') ?? '';
const rawUrl = (c: Content) => `api/raw?path=${encodeURIComponent(c.id)}&v=${c.version}`;

function ContentPreview({ content, bytes, source, onSource, finish }: {
  content: Content; bytes?: Uint8Array<ArrayBuffer>; source: boolean; onSource: (source: boolean) => void; finish: (error?: unknown) => void;
}) {
  const [split, setSplit] = useState(false);
  const file = useMemo((): PreviewFile => {
    const kind = kindOf(content.coarse, content.name);
    const ref: ChatRef = { time: content.time, what: content.what, n: content.n };
    return {
      // 書き込みの鍵は chat:<窓の id>:<種類>:<番号>（chat-annotations.mjs の parseChatId が読む形）
      id: `chat:${content.id}:${content.what}:${content.n}`, name: content.title || content.name, kind, ref,
      meta: text('fetched', { time: date(content.fetchedAt), size: size(content.size) }),
      text: content.text, src: kind === 'image' || kind === 'svg' ? rawUrl(content) : undefined, bytes,
      delimiter: content.delimiter,
      note: kind === 'none' ? text('errors.unsupported') : undefined,
    };
  }, [content, bytes]);
  const page = useMemo((): PageFile => ({ path: content.id, name: content.name, kind: content.coarse, size: content.size, fetchedAt: content.fetchedAt }), [content]);
  const host = useMemo((): PreviewHost => ({
    content: { renderMarkdown: markdownContent, loadAsset: noAsset, parseTable, translate },
    html: ({ onReady, onBar }) => <HtmlFrame file={page} onReady={onReady} onBar={onBar} />,
    readPdf,
    ready: finish,
  }), [page, finish]);
  // 窓の外枠の操作（Pleiad の FilePage と同じ。右パネルは Albireo に無いので toPanel は渡さない）
  const frame = useSyncExternalStore(watchWindow, previewWindow);
  const handle = useRef<PreviewHandle>(null);
  const win = useMemo((): PreviewWindowControls | undefined => frame ? {
    close: () => sendWindowAction('close'),
    ...(frame.max == null ? {} : { max: { on: frame.max, toggle: () => sendWindowAction('max') } }),
  } : undefined, [frame]);
  useEffect(() => {
    if (!frame) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented && handle.current?.escape()) event.preventDefault(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [frame]);
  return <Preview file={file} where={frame ? 'modal' : 'panel'} win={win} handle={handle} scope={SCOPE} comments host={host}
    view={source ? 'source' : split ? 'split' : 'render'}
    onView={view => { setSplit(view === 'split'); onSource(view === 'source'); }} />;
}

/** 人が触ったとみなす操作（Pleiad の entry.tsx の activity と同じ） */
const activity = ['pointerdown', 'keydown', 'scroll', 'input', 'selectstart', 'copy'];

export function ContentPage({ container }: { container: HTMLElement }) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<unknown>();
  const [content, setContent] = useState<{ value: Content; bytes?: Uint8Array<ArrayBuffer> }>();
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [revision, setRevision] = useState(0);
  const [boot, setBoot] = useState(0);
  const [languageRevision, setLanguageRevision] = useState(0);
  const [pending, setPending] = useState(false);
  const [source, setSource] = useState(query.get('view') === 'source');
  const [ai, setAi] = useState<ContentAiState | null>(null);
  const touched = useRef(false);
  const changeSource = useCallback((next: boolean) => { setSource(next); reportPageView(next ? 'source' : 'preview'); }, []);
  const finish = useCallback((e?: unknown) => {
    if (e) { setError(e); setState('failed'); } else setState('ready');
  }, []);
  // 読み込みに失敗したら、開き直さずにその場でやり直せるようにする
  const retry = useCallback(() => {
    setError(undefined);
    setState('loading');
    setReady(false);
    setPending(false);
    touched.current = false;
    setBoot(value => value + 1);
    setRevision(value => value + 1);
  }, []);
  // 以下の reread と command は Pleiad の web/ui/read-only-pages/entry.tsx（fa5c77882）の ReadOnlyPage と同じ。
  // 見せているファイルが変わった（main の pleiad-host.ts の pageChanged が 'changed' を届ける）: 人が触っていなければ読み直し、
  // 触っていれば「更新を表示」を出す
  const reread = useCallback(() => {
    touched.current = false;
    setPending(false);
    setRevision(value => value + 1);
  }, []);
  useEffect(() => {
    const lifetime = new AbortController();
    const { signal } = lifetime;
    void initializeEnv(signal).then(() => { if (!signal.aborted) setReady(true); }, e => { if (!signal.aborted) { setError(e); setState('failed'); } });
    function markTouched() { touched.current = true; }
    function command(event: Event) {
      const detail = (event as CustomEvent).detail;
      const type = detail?.type;
      if (type === 'view') setSource(detail.view === 'source');
      if (type === 'ai-marks') { setAi(prev => newer(prev, detail as ContentAiState)); return; }
      // 話している箇所の印（[[point:N]]）。印は替えず、指す番号だけを替える（古い知らせは捨てる）
      if (type === 'ai-point') {
        const { activeIndex, pointSeq } = detail as { activeIndex: number | null; pointSeq: number };
        setAi(prev => (prev && (prev.pointSeq ?? 0) < pointSeq ? { ...prev, activeIndex, pointSeq } : prev));
        return;
      }
      if (type === 'reread' || (type === 'changed' && !touched.current)) reread();
      else if (type === 'changed') setPending(true);
    }
    for (const name of activity) document.addEventListener(name, markTouched, { capture:true, passive:true, signal });
    window.addEventListener('pleiad:page-command', command, { signal });
    window.addEventListener('pleiad:refresh', () => setLanguageRevision(value => value + 1), { signal });
    // AI が印を足した（主の窓が知らせる）: 読み直す
    const channel = new BroadcastChannel(CONTENT_CHANNEL);
    channel.onmessage = (event) => { if (event.data?.type === 'changed' && event.data.id === id) setRevision(value => value + 1); };
    return () => { lifetime.abort(); channel.close(); };
  }, [reread, boot]);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      const value = await api('content', { path: id }, signal) as Content;
      // PDF はバイト列で渡す（Pleiad の FilePage と同じ）。画像は同じ origin の URL で読む
      const bytes = value.coarse === 'pdf'
        ? new Uint8Array(await (await fetch(rawUrl(value), { cache: 'no-store', signal })).arrayBuffer()) : undefined;
      if (signal.aborted) return;
      document.title = `${value.title || value.name} · Albireo`;
      // 版が同じ（AI が印を描いただけ）なら中身はそのまま。Preview を作り直さず、スクロールの位置を保つ
      setContent(prev => (prev && prev.value.version === value.version && prev.value.id === value.id ? prev : { value, bytes }));
      setAi(prev => newer(prev, value.ai));
    })().catch(e => { if (!signal.aborted) { setError(e); setState('failed'); } });
    return () => controller.abort();
  }, [ready, revision]);
  useEffect(() => {
    container.setAttribute('aria-busy', String(state === 'loading'));
    reportPageState(error ? 'failed' : state);
  }, [container, state, error]);
  if (error) return <div className="page-error error" role="alert">
    <p>{text('errors.read-failed')}</p>
    <Button onClick={retry}>{text('reload')}</Button>
  </div>;
  return <>
    {ready && content && <ContentPreview key={`${languageRevision}:${content.value.version}`} content={content.value} bytes={content.bytes}
      source={source} onSource={changeSource} finish={finish} />}
    {ready && content && <AiLayer container={container} ai={ai} image={content.value.coarse === 'image'}
      lines={content.value.text === undefined ? 0 : content.value.text.split('\n').length} />}
    {state === 'loading' && !content && <DelayedWait label={String(t('ui:git.loading'))}><div /></DelayedWait>}
    {pending && <div className="page-changed">
      <span>{text('updated.body')}</span><Button onClick={reread}>{text('updated.show')}</Button>
    </div>}
  </>;
}
