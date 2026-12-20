// AI の説明の層（読むだけ）。タブの中の文書（コード・Markdown・表・PDF）に AI の印を重ね、ステップ解説の札を出す。持ち主：単位 E。
// - 印は Pleiad の Preview の文書の箱（.pv-doc）の中に、文書の座標で置く。Preview は文書を .pv-world の transform で動かす（拡大・移動）ので、
//   同じ箱の中に置けば、人がどう動かしても印は行・見出しと一緒に動き、ずれない。線の太さと札の大きさは倍率によらず同じに見せる。
// - HTML（HtmlFrame の iframe。別の origin）は、iframe の中の受け手（main の content/html-marks-client.mjs）へ postMessage で渡し、中の文書に描く。
// - 画像は main が印を絵に描き込む（content/marks.ts の markedSvg）ので、ここはステップの札だけ。
// - 人の書き込み（Pleiad の ink.ts・comments.ts）には書かない。人が送る絵とコメント（MainNotes.tsx・sendWithNotes）に AI の印は入らない。
// - 送る（スクロール）は Preview の回すの操作（wheel）を同じ量だけ起こす。Pleiad の写しに手を入れずに、Preview の移動の決まり（端で止まる）に乗る。
// - 話している箇所（ai.activeIndex。[[point:N]] の N＝印に出ている番号）は、ほかの印を薄くし（.ai-dim）、矢印の指し手（.ai-ptr）と
//   光の面（.ai-spot）をその印へ滑らせる。新しく指した印が見えない所にあれば、面の上から 3 割の高さへ送る。画像（印は絵に描き込み済み）も指し手と面は出す。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ContentAiState, MarkColor } from '@shared/content';
import { findAnchor, positionTags } from '@shared/content-anchor.mjs';
import { markGeometry, type MarkAnchor, type MarkBox, type MarkUnit } from '@shared/content-marks';
import './ai-layer.css';

type Drawn = { key: number; color: MarkColor; shape: string; paths: string[]; tag: [number, number] | null; right: boolean; text: string; note: boolean; n: number | null };

/** 印の大きさ（文書の px）を Pleiad の余白のトークンから読む（pad＝--sp-1・head＝--sp-3・reach＝--sp-6） */
function unitOf(el: Element): MarkUnit {
  const css = getComputedStyle(el);
  const px = (name: string) => parseFloat(css.getPropertyValue(name)) || 0;
  return { pad: px('--sp-1'), head: px('--sp-3'), reach: px('--sp-6') };
}

/** 送った後に印を置く高さ（面の上からの割合） */
const SCROLL_AT = 0.3;
/** 指し手が次の印へ滑る時間 */
const GLIDE_MS = 320;

type Box = { x: number; y: number; w: number; h: number };
const reduceMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 文書の箱（doc）の中の box が面（.pv-stage）から外れていれば、面の上から SCROLL_AT の所へ送る（Preview の wheel に乗る） */
function scrollInto(doc: HTMLElement, box: Box, z: number, reach: number) {
  const stage = doc.closest('.pv-stage'), world = doc.closest('.pv-world');
  if (!stage || !world?.classList.contains('ready')) return false;
  const dr = doc.getBoundingClientRect(), sr = stage.getBoundingClientRect();
  const top = dr.top + box.y * z, bottom = dr.top + (box.y + box.h) * z;
  const left = dr.left + box.x * z, right = dr.left + (box.x + box.w) * z;
  const inY = top >= sr.top && (bottom <= sr.bottom || bottom - top > sr.height);
  const inX = left >= sr.left && (right <= sr.right || right - left > sr.width);
  const dy = inY ? 0 : top - (sr.top + sr.height * SCROLL_AT);
  const dx = inX ? 0 : left - (sr.left + reach);
  if (dx || dy) stage.dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: dy, deltaMode: 0, bubbles: true, cancelable: true }));
  return true;
}

export function AiLayer({ container, ai, image, lines }: { container: HTMLElement; ai: ContentAiState | null; image: boolean; lines: number }) {
  const [doc, setDoc] = useState<HTMLElement | null>(null);
  const [row, setRow] = useState<HTMLElement | null>(null);
  const [frame, setFrame] = useState<HTMLIFrameElement | null>(null);
  const [drawn, setDrawn] = useState<Drawn[]>([]);
  // 話している印の箱（文書の座標）。無ければ指していない。spotOnly は線の無い印（画像・point）だけ光の枠を出す
  const [target, setTarget] = useState<Box | null>(null);
  const [spotOnly, setSpotOnly] = useState(false);
  const layer = useRef<HTMLDivElement>(null);
  const ptr = useRef<HTMLDivElement>(null);
  const spot = useRef<HTMLDivElement>(null);
  const at = useRef<Box | null>(null);
  const scrolled = useRef(0);
  const pointScrolled = useRef(-1);
  const tick = useRef(0);
  const aiRef = useRef(ai);
  aiRef.current = ai;

  const measure = useCallback(() => {
    tick.current = 0;
    const state = aiRef.current;
    if (!doc || !doc.isConnected || !state || doc.classList.contains('doc-html')) { setDrawn((d) => (d.length ? [] : d)); setTarget(null); return; }
    const dr = doc.getBoundingClientRect();
    const W = doc.offsetWidth, H = doc.offsetHeight;
    const z = W ? dr.width / W : 1;
    // 画像は印を絵に描き込み済み（main の markedSvg と同じ形・余白 0 で場所だけ測る）。線と札は描かない
    const unit = image ? { ...unitOf(doc), pad: 0 } : unitOf(doc);
    const out: Drawn[] = [];
    let focus: MarkBox | null = null;
    let active: MarkBox | null = null;
    let activeNeedsSpot = false;
    const want = Number.isInteger(state.activeIndex) && (state.activeIndex ?? 0) >= 1 ? state.activeIndex! : null;
    let n = 0;
    state.marks.forEach((m, i) => {
      if (image && (m.shape === 'pencil' ? !m.points?.length : m.x === undefined || m.y === undefined)) return;
      let anchor: MarkAnchor | null = null;
      if (m.line !== undefined || m.selector || m.targetText) {
        const r = findAnchor(doc, m, layer.current);
        if (r) anchor = { x: (r.left - dr.left) / z, y: (r.top - dr.top) / z, w: r.width / z, h: r.height / z, table: r.table };
        else if (m.line !== undefined && lines > 0) {
          // 行の要素の無い表示（Markdown を描いた所など）は、行の数の割合で置く
          const end = m.endLine ?? m.line;
          anchor = { x: 0, y: ((m.line - 1) / lines) * H, w: W, h: Math.max(1, end - m.line + 1) / lines * H };
        } else return;
      }
      const g = markGeometry(m, anchor, { w: W, h: H }, unit);
      const note = m.shape === 'comment';
      const num = note ? null : ++n;
      if (num !== null && num === want) { active = g.area; activeNeedsSpot = image || m.shape === 'point'; }
      if (i === state.focusIndex) focus = g.area;
      // point は線も札も描かない（指す先だけ）。画像は描き込み済み
      if (image || m.shape === 'point') return;
      out.push({ key: i, color: m.color ?? 'red', shape: m.shape, paths: g.paths, tag: g.tag, right: g.tagAlign === 'right', note, n: num,
        text: m.label ?? '' });
    });
    setDrawn(out);
    const hit = active as MarkBox | null;
    setSpotOnly(activeNeedsSpot);
    setTarget((prev) => (hit && prev && prev.x === hit.x && prev.y === hit.y && prev.w === hit.w && prev.h === hit.h ? prev : hit));
    // 新しく指した印が見えない所にあれば送る（指すごとに 1 度だけ。開き直した後は前に指した所へ送らない）
    const seq = state.pointSeq ?? 0;
    if (pointScrolled.current < 0) pointScrolled.current = seq;
    if (hit && seq > pointScrolled.current) {
      if (scrollInto(doc, hit, z, unit.reach)) pointScrolled.current = seq;
      return;
    }
    // 新しく描いた最初の印まで送る（描くごとに 1 度だけ。Preview の用意ができてから）
    const box = focus as MarkBox | null;
    if (!state.scroll || state.seq <= scrolled.current || !box) return;
    if (scrollInto(doc, box, z, unit.reach)) scrolled.current = state.seq;
  }, [doc, image, lines]);

  // 札は拡大しても同じ大きさ。倍率を変えたときだけ測り直し、パンでは行と一緒に動かす。
  useLayoutEffect(() => {
    const el = layer.current;
    if (!doc || !el || !drawn.length) return;
    const world = doc.closest<HTMLElement>('.pv-world');
    const stage = doc.closest('.pv-stage');
    const place = () => {
      const bounds = doc.getBoundingClientRect();
      if (!doc.offsetWidth) return;
      const zoom = bounds.width / doc.offsetWidth;
      // 縮小したときは文書の外の左右の余白にも札を置ける。縦は文書と一緒にスクロールする。
      const view = stage?.getBoundingClientRect();
      if (view && view.left <= bounds.left && view.right >= bounds.right) {
        bounds.x = view.left;
        bounds.width = view.width;
      }
      positionTags(doc, el, bounds, zoom, unitOf(doc).pad);
    };
    place();
    if (!world) return;
    let zoom = world.style.getPropertyValue('--z');
    const watch = new MutationObserver(() => {
      const next = world.style.getPropertyValue('--z');
      if (next !== zoom) { zoom = next; place(); }
    });
    watch.observe(world, { attributes: true, attributeFilter: ['style'] });
    return () => watch.disconnect();
  }, [doc, drawn]);

  // 指し手と光の面を、話している印へ滑らせる（数の位置を毎こま書き換える。動きを減らす設定ではすぐ移す）
  useEffect(() => {
    if (!target) { at.current = null; return; }
    const from = at.current && !reduceMotion() ? at.current : target;
    const place = (b: Box) => {
      at.current = b;
      const p = ptr.current, s = spot.current;
      if (p) {
        const u = unitOf(p);
        // 右端を基準にして、左端の列でも指し手を表の外の余白に出す。
        p.style.left = `${b.x}px`;
        p.style.top = `${b.y + Math.min(b.h, u.reach) / 2}px`;
      }
      if (s) { s.style.left = `${b.x}px`; s.style.top = `${b.y}px`; s.style.width = `${b.w}px`; s.style.height = `${b.h}px`; }
    };
    if (from === target) { place(target); return; }
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / GLIDE_MS), e = 1 - (1 - k) ** 3;
      const mix = (a: number, b: number) => a + (b - a) * e;
      place({ x: mix(from.x, target.x), y: mix(from.y, target.y), w: mix(from.w, target.w), h: mix(from.h, target.h) });
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, drawn]);
  const schedule = useCallback(() => { if (!tick.current) tick.current = requestAnimationFrame(measure); }, [measure]);
  useEffect(() => () => { if (tick.current) cancelAnimationFrame(tick.current); tick.current = 0; }, [measure]);

  // Preview の文書の箱・重ねる面・HTML の iframe を探す（Preview は読み込みや表示の切り替えで作り直す）
  useEffect(() => {
    const look = () => {
      setDoc(container.querySelector<HTMLElement>('.pv-doc'));
      setRow(container.querySelector<HTMLElement>('.pv-row'));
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
      if (state) win.postMessage({ type: 'albireo:ai-marks', marks: state.marks, seq: state.seq, scroll: state.scroll, focusIndex: state.focusIndex,
        activeIndex: state.activeIndex ?? null, pointSeq: state.pointSeq ?? 0 }, origin);
    };
    const ready = (event: MessageEvent) => { if (event.source === win && event.data?.type === 'albireo:ai-ready') post(); };
    window.addEventListener('message', ready);
    post();
    return () => window.removeEventListener('message', ready);
  }, [frame, ai, image]);

  const step = ai?.step;
  const pointing = target !== null;
  // 指している間は、話している印のほかを薄くする（comment の札も薄くする）
  const fade = (d: Drawn) => (!pointing ? '' : d.n !== null && d.n === ai?.activeIndex ? ' ai-active' : ' ai-dim');
  return <>
    {doc && (drawn.length > 0 || pointing) && createPortal(<div ref={layer} className="ai-layer" data-ai-layer aria-hidden="true">
      {pointing && spotOnly && <div ref={spot} className="ai-spot" />}
      <svg className="ai-ink">
        {drawn.map((d) => <g key={d.key} className={`ai-c-${d.color}${fade(d)}`}>
          {d.paths.map((p, i) => <g key={i}><path className="under" d={p} /><path className="over" d={p} /></g>)}
        </g>)}
      </svg>
      {drawn.map((d) => d.tag && <div key={d.key} className={`ai-tag ai-c-${d.color}${d.note ? ' note' : ''}${d.right ? ' right' : ''}${fade(d)}`}
        data-ai-tag={d.shape} style={{ left: d.tag[0], top: d.tag[1] }}>
        <span>{d.note ? (d.text || '…') : d.n}</span>{!d.note && d.text && <span data-caption> · {d.text}</span>}
      </div>)}
      {pointing && <div ref={ptr} className="ai-ptr">
        <svg viewBox="0 0 24 24"><path d="M5 3L19 11.5L12.2 13.4L9.2 20L5 3Z" /></svg>
      </div>}
    </div>, doc)}
    {step && row && createPortal(<div className="ai-step" data-ai-layer role="status" aria-live="polite">
      <b>{step.current} / {step.total}</b>{step.title && <span>{step.title}</span>}
    </div>, row)}
  </>;
}
