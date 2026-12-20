// AI の説明の層（読むだけ）。タブの中の文書（コード・Markdown・表・PDF）に AI の印を重ね、ステップ解説の札を出す。持ち主：単位 E。
// - 印は Pleiad の Preview の文書の箱（.pv-doc）の中に、文書の座標で置く。Preview は文書を .pv-world の transform で動かす（拡大・移動）ので、
//   同じ箱の中に置けば、人がどう動かしても印は行・見出しと一緒に動き、ずれない。線の太さと札の大きさは倍率によらず同じに見せる。
// - HTML（HtmlFrame の iframe。別の origin）は、iframe の中の受け手（main の content/html-marks-client.mjs）へ postMessage で渡し、中の文書に描く。
// - 画像は main が印を絵に描き込む（content/marks.ts の markedSvg）ので、ここはステップの札だけ。
// - 人の書き込み（Pleiad の ink.ts・comments.ts）には書かない。人が送る絵とコメント（MainNotes.tsx・sendWithNotes）に AI の印は入らない。
// - 送る（スクロール）は Preview の回すの操作（wheel）を同じ量だけ起こす。Pleiad の写しに手を入れずに、Preview の移動の決まり（端で止まる）に乗る。
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ContentAiState, MarkColor } from '@shared/content';
import { findAnchor } from '@shared/content-anchor.mjs';
import { markGeometry, type MarkBox, type MarkUnit } from '@shared/content-marks';
import './ai-layer.css';

type Drawn = { key: number; color: MarkColor; paths: string[]; tag: [number, number]; right: boolean; text: string; note: boolean };

/** 印の大きさ（文書の px）を Pleiad の余白のトークンから読む（pad＝--sp-1・head＝--sp-3・reach＝--sp-6） */
function unitOf(el: Element): MarkUnit {
  const css = getComputedStyle(el);
  const px = (name: string) => parseFloat(css.getPropertyValue(name)) || 0;
  return { pad: px('--sp-1'), head: px('--sp-3'), reach: px('--sp-6') };
}

/** 送った後に印を置く高さ（面の上からの割合） */
const SCROLL_AT = 0.3;

export function AiLayer({ container, ai, image, lines }: { container: HTMLElement; ai: ContentAiState | null; image: boolean; lines: number }) {
  const [doc, setDoc] = useState<HTMLElement | null>(null);
  const [over, setOver] = useState<HTMLElement | null>(null);
  const [frame, setFrame] = useState<HTMLIFrameElement | null>(null);
  const [drawn, setDrawn] = useState<Drawn[]>([]);
  const layer = useRef<HTMLDivElement>(null);
  const scrolled = useRef(0);
  const tick = useRef(0);
  const aiRef = useRef(ai);
  aiRef.current = ai;

  const measure = useCallback(() => {
    tick.current = 0;
    const state = aiRef.current;
    if (!doc || !doc.isConnected || !state || image || doc.classList.contains('doc-html')) { setDrawn((d) => (d.length ? [] : d)); return; }
    const dr = doc.getBoundingClientRect();
    const W = doc.offsetWidth, H = doc.offsetHeight;
    const z = W ? dr.width / W : 1;
    const unit = unitOf(doc);
    const out: Drawn[] = [];
    let focus: MarkBox | null = null;
    let n = 0;
    state.marks.forEach((m, i) => {
      let anchor: MarkBox | null = null;
      if (m.line !== undefined || m.selector || m.targetText) {
        const r = findAnchor(doc, m, layer.current);
        if (r) anchor = { x: (r.left - dr.left) / z, y: (r.top - dr.top) / z, w: r.width / z, h: r.height / z };
        else if (m.line !== undefined && lines > 0) {
          // 行の要素の無い表示（Markdown を描いた所など）は、行の数の割合で置く
          const end = m.endLine ?? m.line;
          anchor = { x: 0, y: ((m.line - 1) / lines) * H, w: W, h: Math.max(1, end - m.line + 1) / lines * H };
        } else return;
      }
      const g = markGeometry(m, anchor, { w: W, h: H }, unit);
      const note = m.shape === 'comment';
      if (!note) n++;
      out.push({ key: i, color: m.color ?? 'red', paths: g.paths, tag: g.tag, right: g.tagAlign === 'right', note,
        text: note ? (m.label || '…') : m.label ? `${n}  ${m.label}` : String(n) });
      if (i === state.focusIndex) focus = g.area;
    });
    setDrawn(out);
    // 新しく描いた最初の印まで送る（描くごとに 1 度だけ。Preview の用意ができてから）
    const box = focus as MarkBox | null;
    if (!state.scroll || state.seq <= scrolled.current || !box) return;
    const stage = doc.closest('.pv-stage'), world = doc.closest('.pv-world');
    if (!stage || !world?.classList.contains('ready')) return;
    scrolled.current = state.seq;
    const sr = stage.getBoundingClientRect();
    const top = dr.top + box.y * z, bottom = dr.top + (box.y + box.h) * z;
    const left = dr.left + box.x * z, right = dr.left + (box.x + box.w) * z;
    const inY = top >= sr.top && bottom <= sr.bottom;
    const inX = left >= sr.left && (right <= sr.right || right - left > sr.width);
    const dy = inY ? 0 : top - (sr.top + sr.height * SCROLL_AT);
    const dx = inX ? 0 : left - (sr.left + unit.reach);
    if (dx || dy) stage.dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: dy, deltaMode: 0, bubbles: true, cancelable: true }));
  }, [doc, image, lines]);
  const schedule = useCallback(() => { if (!tick.current) tick.current = requestAnimationFrame(measure); }, [measure]);
  useEffect(() => () => { if (tick.current) cancelAnimationFrame(tick.current); tick.current = 0; }, [measure]);

  // Preview の文書の箱・重ねる面・HTML の iframe を探す（Preview は読み込みや表示の切り替えで作り直す）
  useEffect(() => {
    const look = () => {
      setDoc(container.querySelector<HTMLElement>('.pv-doc'));
      setOver(container.querySelector<HTMLElement>('.pv-over'));
      setFrame(container.querySelector<HTMLIFrameElement>('iframe.html-preview'));
    };
    look();
    const mine = (node: Node) => !!(node instanceof Element ? node : node.parentElement)?.closest('[data-ai-layer]');
    const watch = new MutationObserver((records) => {
      if (records.every((r) => mine(r.target))) return;
      look();
      schedule();
    });
    watch.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    return () => watch.disconnect();
  }, [container, schedule]);
  // 文書の大きさが変わった（画像・図の読み込み・窓の幅）・印が替わった → 測り直す
  useEffect(() => {
    if (!doc) return;
    const ro = new ResizeObserver(schedule);
    ro.observe(doc);
    void document.fonts?.ready.then(schedule);
    schedule();
    return () => ro.disconnect();
  }, [doc, schedule]);
  useEffect(() => { schedule(); }, [ai, schedule]);

  // HTML: iframe の中の受け手へ渡す。受け手の用意ができた（読み直しを含む）ら渡し直す
  useEffect(() => {
    const win = frame?.contentWindow;
    if (!frame || !win || image) return;
    let origin = '';
    try { origin = new URL(frame.src).origin; } catch { return; }
    const post = () => {
      const state = aiRef.current;
      if (state) win.postMessage({ type: 'albireo:ai-marks', marks: state.marks, seq: state.seq, scroll: state.scroll, focusIndex: state.focusIndex }, origin);
    };
    const ready = (event: MessageEvent) => { if (event.source === win && event.data?.type === 'albireo:ai-ready') post(); };
    window.addEventListener('message', ready);
    post();
    return () => window.removeEventListener('message', ready);
  }, [frame, ai, image]);

  const step = ai?.step;
  return <>
    {doc && drawn.length > 0 && createPortal(<div ref={layer} className="ai-layer" data-ai-layer aria-hidden="true">
      <svg className="ai-ink">
        {drawn.map((d) => <g key={d.key} className={`ai-c-${d.color}`}>
          {d.paths.map((p, i) => <g key={i}><path className="under" d={p} /><path className="over" d={p} /></g>)}
        </g>)}
      </svg>
      {drawn.map((d) => <div key={d.key} className={`ai-tag ai-c-${d.color}${d.note ? ' note' : ''}${d.right ? ' right' : ''}`}
        style={{ left: d.tag[0], top: d.tag[1] }}><span>{d.text}</span></div>)}
    </div>, doc)}
    {step && over && createPortal(<div className="ai-step" data-ai-layer role="status" aria-live="polite">
      <b>{step.current} / {step.total}</b>{step.title && <span>{step.title}</span>}
    </div>, over)}
  </>;
}
