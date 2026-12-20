// 外のアプリの上の透明な窓（画面の一時ホワイトボード）。本体は src/main/computer/overlay.ts。
// - 要素の操作の光の枠（computer:mark）と、AI の指差し（computer:point。ゴーストのカーソルが滑って光の枠で示す）
// - 書き込み（computer:board）: AI の印と人の線・枠・コメントを 1 枚の SVG に描く（形は @shared/screen-board）
// - 上の中央のパレット: 下を操作・えんぴつ・枠・コメント・8 色・隠す・閉じる。人の書き込みは 1 つずつ消せ、6 秒は戻せる
// 人が描き終えるたびに、本体が写した画面に線を焼き込んだ絵と縮み絵を作って返す（次の送信に添える）
import { Albireo } from '../foundation';
import { INK_LIMIT, SCREEN_COLORS, type OperateMark, type ScreenBoard, type ScreenColor, type ScreenInk } from '@shared/computer';
import { boardSvg, commentLayout, inkBox, pillSize, thumbCrop, topInkHit, union, type BoardStyle } from '@shared/screen-board';
import type { Settings } from '@shared/settings';
import './overlay.css';

const { ui, i18n } = Albireo();
const bridge = window.albireo;
const ghost = document.querySelector<HTMLElement>('#gh')!;
const light = document.querySelector<HTMLElement>('#hl')!;
const boardEl = document.querySelector<HTMLElement>('#board')!;
const drawEl = document.querySelector<HTMLElement>('#draw')!;
const pal = document.querySelector<HTMLElement>('#pal')!;
const memo = document.querySelector<HTMLElement>('#memo')!;
const undoEl = document.querySelector<HTMLElement>('#undo')!;
const undoBtn = document.querySelector<HTMLButtonElement>('#undobtn')!;
const del = document.querySelector<HTMLButtonElement>('#del')!;
const cin = document.querySelector<HTMLElement>('#cin')!;
const ctext = document.querySelector<HTMLTextAreaElement>('#ctext')!;
const colorsEl = document.querySelector<HTMLElement>('#colors')!;
const eye = document.querySelector<HTMLButtonElement>('#eye')!;
const params = new URLSearchParams(location.search);
let generation = 0;
/** 縮み絵の高さ（src/renderer/pleiad-adapter/MainNotes.tsx の THUMB_HEIGHT と同じ） */
const THUMB_HEIGHT = 176;
/** 鉛筆の点を足す最小の動き（画面の DIP。細かすぎる点で線を重くしない） */
const MIN_STEP = 2;

ghost.innerHTML = ui.ghostSVG() + '<span class="tag"><span data-icon="sparkle"></span><span class="who" data-i18n="tag.ai"></span></span>';
colorsEl.innerHTML = SCREEN_COLORS.map((c) =>
  `<button class="ui-btn" type="button" data-size="sm" data-color="${c}" data-i18n-label="board.c.${c}" data-tip data-tip-side="bottom" aria-pressed="false"><span class="ov-chip" data-c="${c}"></span></button>`).join('');
// 色のボタンは data-icon を持たないので、中の見本をそのまま残す
ui.mount();
function configure(s: Settings) {
  ui.setSound(s.sound);
  i18n.setLang(params.get('lang') === 'en' ? 'en' : params.get('lang') === 'ja' ? 'ja' : s.lang);
  syncPalette();
}
bridge.on('settings:changed', configure);
void bridge.invoke('settings:get', undefined).then(configure);

const wait = (beats: number) => new Promise<void>((r) => setTimeout(r, ui.sec('--dur-beat') * beats * 1000));

// ---------- 光の枠とゴースト（要素の操作・指差し） ----------
function startGhost() {
  if (getComputedStyle(ghost).opacity === '0') {
    ui.animate(ghost, {
      x: Math.min(innerWidth, Math.max(0, Number(params.get('startX') ?? innerWidth))),
      y: Math.min(innerHeight, Math.max(0, Number(params.get('startY') ?? innerHeight))),
    }, { duration: 0 });
  }
}
function padded(r: { x: number; y: number; w: number; h: number }) {
  const pad = ui.num('--sp-1');
  return { x: r.x - pad, y: r.y - pad, w: r.w + 2 * pad, h: r.h + 2 * pad };
}
function release() {
  ui.unspot(light);
  ui.fade(ghost, { opacity: 0 }, '--dur-base');
}
async function draw(mark: OperateMark | null) {
  const seq = ++generation;
  if (!mark?.rect) { release(); return; }
  const box = padded(mark.rect);
  startGhost();
  setTag(null);
  ui.spot(light, box);
  ui.fade(ghost, { opacity: 1 }, '--dur-base');
  await ui.move(ghost, { x: box.x + box.w * .6, y: box.y + box.h * .55 }, 'glide');
  if (seq !== generation) return;
  await wait(.3);
  if (seq !== generation) return;
  await ui.ghostClick(ghost);
  await wait(.8);
  if (seq === generation) void draw(null);
}
/** ゴーストの札の文（指差しの label。無ければ Albireo） */
function setTag(label: string | null) {
  const who = ghost.querySelector<HTMLElement>('.who');
  if (!who) return;
  if (label) { who.removeAttribute('data-i18n'); who.textContent = label; }
  else { who.dataset.i18n = 'tag.ai'; who.textContent = i18n.t('tag.ai'); }
}
/**
 * 指差し: ゴーストが滑って指し、光の枠で示す。消すのは本体（POINT_MS の後の null）。
 * bare は声に合わせた指差し（focusAi）。印にはもう番号の札があるので、ゴーストの札を隠して矢印だけを滑らせ、押す動きもしない
 */
async function point(p: { x: number; y: number; w: number; h: number; label?: string; bare?: boolean; spot?: boolean } | null) {
  const seq = ++generation;
  if (!p) { release(); setTag(null); ghost.classList.remove('bare'); return; }
  const box = padded(p);
  startGhost();
  ghost.classList.toggle('bare', !!p.bare);
  setTag(p.label ?? null);
  const showSpot = (!p.bare || !!p.spot) && (p.w > 0 || p.h > 0);
  if (showSpot) ui.spot(light, box); else ui.unspot(light);
  ui.fade(ghost, { opacity: 1 }, '--dur-base');
  const gx = p.bare && !p.spot && p.w > 0 ? Math.max(ui.num('--sp-1'), p.x - ui.num('--sz-cursor')) : p.x + p.w / 2;
  const gy = p.bare && !p.spot && p.h > 0 ? p.y + Math.min(p.h * .38, ui.num('--sp-7')) : p.y + p.h / 2;
  await ui.move(ghost, { x: gx, y: gy }, 'glide');
  if (seq === generation && !p.bare) await ui.ghostClick(ghost);
}

// ---------- 書き込み ----------
type Hist =
  | { type: 'add'; index: number; dropped?: ScreenInk }
  | { type: 'del'; item: ScreenInk; index: number }
  | { type: 'edit'; index: number; prev: ScreenInk }
  | { type: 'close' };

let board: ScreenBoard = { ai: [], human: [], mode: 'pass', color: 'red', hidden: false, palette: false };
/** 描いている途中の線（離すまで本体へ送らない） */
let stroke: ScreenInk | null = null;
let start: { x: number; y: number } | null = null;
/** hover（kb=false）かキー（kb=true）で選んだ人の書き込み */
let hot: { i: number; kb: boolean } | null = null;
let hotTimer: ReturnType<typeof setTimeout> | undefined;
let history: Hist[] = [];
let editing: { index: number; item: Extract<ScreenInk, { t: 'comment' }> } | null = null;
let undoTimer: ReturnType<typeof setTimeout> | undefined;
let closing = false;
let undoShown = false;
let undoForClose = false;

const measure = document.createElement('canvas').getContext('2d')!;
function style(): BoardStyle {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string) => cs.getPropertyValue(name).trim();
  const font = ui.num('--fs-mk'), family = v('--font');
  measure.font = `700 ${font}px ${family}`;
  return {
    colors: Object.fromEntries(SCREEN_COLORS.map((c) => [c, v(`--c-mk-${c}`)])) as Record<ScreenColor, string>,
    paper: v('--c-mk-paper'), edge: v('--c-mk-edge'), text: v('--c-mk-text'),
    stroke: ui.num('--sz-mk-stroke'), halo: ui.num('--sz-mk-halo'), rim: ui.num('--sz-mk-rim'), hit: ui.num('--sz-mk-hit'), head: ui.num('--sz-mk-head'),
    font, padX: ui.num('--sp-2'), padY: ui.num('--sp-1'), radius: ui.num('--r-md'), gap: ui.num('--sp-2'),
    ring: ui.num('--sz-mk-ring'), pillMax: ui.num('--sz-mk-pill'), family,
    measureTag: (text) => Math.ceil(measure.measureText(text).width),
    aiPad: ui.num('--sz-mk-pad'), dim: ui.num('--op-mk-dim'), calm: ui.num('--op-mk-calm'),
  };
}
const size = () => ({ w: innerWidth, h: innerHeight });
/** 入力中のコメントだけは札を隠す（入力欄を同じ所へ重ねる） */
const visibleHuman = () => board.human.filter((_, i) => i !== editing?.index);
const humanNow = () => (stroke ? [...visibleHuman(), stroke] : visibleHuman());
function render() {
  boardEl.innerHTML = boardSvg({
    ai: board.ai, human: humanNow(), detail: board.detail,
    reserved: board.ai.length ? Array.from(positions, ([el, y]) => ({
      x: (innerWidth - el.offsetWidth) / 2, y: ui.num('--sp-3') + y, w: el.offsetWidth, h: el.offsetHeight,
    })) : [],
    activeIndex: board.activeIndex ?? null,
    numbered: board.ai.some((m) => m.shape !== 'point'), hotHuman: hot?.i ?? null,
  }, size(), style());
}

// 札を消す途中でも、残る札は上の空きへ同時に移動する。
const positions = new Map<HTMLElement, number>();
function stack() {
  let top = 0;
  for (const [el, shown] of [[pal, board.palette], [memo, !!board.human.length], [undoEl, undoShown]] as const) {
    const from = positions.get(el);
    if (shown) {
      el.hidden = false;
      el.style.pointerEvents = 'auto';
      if (from !== top) {
        const frames = from === undefined ? { opacity: [0, 1], y: [top - ui.num('--sz-rise'), top] } : { y: top };
        ui.animate(el, frames, ui.reduce ? { duration: 0 } : ui.time('--dur-base'));
        positions.set(el, top);
      }
      top += el.offsetHeight + ui.num('--sp-2');
    } else if (from !== undefined) {
      positions.delete(el);
      el.style.pointerEvents = 'none';
      ui.animate(el, { opacity: 0, y: from - ui.num('--sz-rise') }, ui.reduce ? { duration: 0 } : ui.time('--dur-base'))
        .then(() => { if (!positions.has(el)) el.hidden = true; });
    }
  }
}
function syncPalette() {
  for (const b of pal.querySelectorAll<HTMLElement>('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === board.mode));
  for (const b of colorsEl.querySelectorAll<HTMLElement>('[data-color]')) b.setAttribute('aria-pressed', String(b.dataset.color === board.color));
  eye.setAttribute('aria-pressed', String(board.hidden));
  eye.dataset.i18nLabel = board.hidden ? 'board.show' : 'board.hide';
  eye.setAttribute('aria-disabled', String(board.human.length === 0 && board.ai.length === 0));
  const icon = board.hidden ? 'eye-off' : 'eye';
  if (eye.dataset.icon !== icon) { eye.dataset.icon = icon; ui.swapIcon(eye, icon); }
  i18n.apply(pal);
  stack();
}
let lastHidden = false;
function apply(next: ScreenBoard) {
  if (undoForClose && next.palette && !closing) hideUndo();
  if (next.mode !== board.mode || next.hidden) clearHot(true);
  if (editing && next.mode !== 'comment') endComment(false);
  if (board.human.length && !next.human.length && !closing && !undoForClose) { history = []; hideUndo(); }
  const restoring = !board.palette && next.palette && !next.hidden;
  board = next;
  drawEl.hidden = board.mode === 'pass';
  if (board.mode === 'pass') { stroke = null; start = null; }
  if (hot && hot.i >= board.human.length) clearHot(true);
  syncPalette();
  render();
  if (restoring && !ui.reduce) ui.fade(boardEl, { opacity: [0, 1] });
  if (board.hidden !== lastHidden) {
    lastHidden = board.hidden;
    ui.fade(boardEl, { opacity: board.hidden ? ui.num('--op-mk-hidden') : 1 }, '--dur-base');
  }
}

// ---------- 元に戻すの札 ----------
function scheduleUndoHide() {
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => hideUndo(), ui.sec('--dur-undo') * 1000);
}
function showUndo(kind: 'deleted' | 'cleared', forClose = false) {
  undoForClose = forClose;
  const msg = undoEl.querySelector<HTMLElement>('.msg')!;
  msg.dataset.i18n = kind === 'cleared' ? 'board.undo.cleared' : 'board.undo.deleted';
  msg.textContent = i18n.t(msg.dataset.i18n);
  undoShown = true;
  stack();
  if (!forClose) void bridge.invoke('computer:boardUndoState', { open: true });
  scheduleUndoHide();
}
function hideUndo(notifyClose = true) {
  clearTimeout(undoTimer);
  if (!undoShown) return;
  undoShown = false;
  stack();
  // 元に戻す動作そのもののときは、本体のスナップショットを残す（restore が終わってから閉じる）
  if (notifyClose && undoForClose) history = [];
  if (notifyClose) void bridge.invoke('computer:boardUndoState', { open: false });
  undoForClose = false;
}
undoEl.addEventListener('mouseenter', () => clearTimeout(undoTimer));
undoEl.addEventListener('mouseleave', scheduleUndoHide);
undoBtn.addEventListener('click', () => { void undoLast(); });

// ---------- 人の書き込みを本体へ送る ----------
function pushInk(human: ScreenInk[]) {
  // 本体が最古の書き込みを落とす場合も、戻すときに並びを再現する。
  if (human.length > INK_LIMIT) {
    const op = history.at(-1);
    if (op?.type === 'add') op.dropped = human[0];
    human = human.slice(-INK_LIMIT);
  }
  board = { ...board, human };
  render();
  syncPalette();
  void bridge.invoke('computer:boardInk', { human }).then(({ seq, shot }) => {
    if (human.length) void compose(seq, shot, human).catch((error) => console.warn('[overlay] compose failed', error));
  });
}
async function undoLast() {
  clearHot(true);
  const open = undoShown;
  hideUndo(false);
  const op = history.pop();
  if (!op) return;
  if (op.type === 'close') {
    const pending = await bridge.invoke('computer:boardRestore', undefined);
    if (pending) await compose(pending.seq, pending.shot, pending.human).catch((error) => console.warn('[overlay] compose failed', error));
    return;
  }
  const next = board.human.slice();
  if (op.type === 'add') {
    if (op.dropped) next.unshift(op.dropped);
    next.splice(op.index, 1);
  } else if (op.type === 'del') next.splice(Math.min(op.index, next.length), 0, op.item);
  else next[op.index] = op.prev;
  pushInk(next);
  if (op.type === 'del' && !ui.reduce) {
    const item = boardEl.querySelectorAll('.ink')[op.index];
    if (item) ui.fade(item, { opacity: [0, 1] });
  }
  if (open) void bridge.invoke('computer:boardUndoState', { open: false });
}

// ---------- 1 つだけ消す ----------
function itemBox(item: ScreenInk) {
  if (item.t !== 'comment') return inkBox(item, style(), size());
  const p = commentLayout(item.x, item.y, item.text, style(), size()).pill;
  return { x: p.x, y: p.y, w: p.w, h: p.h };
}
function blockedRect(r: { x: number; y: number; w: number; h: number }, x: number, y: number, w: number, h: number, pad: number) {
  return x < r.x + r.w + pad && x + w > r.x - pad && y < r.y + r.h + pad && y + h > r.y - pad;
}
function positionChip(i: number) {
  const item = board.human[i];
  if (!item) return;
  const b = itemBox(item), gap = ui.num('--sp-1'), edge = ui.num('--sp-1');
  const w = ui.num('--sz-btn-sm'), h = w;
  const candidates = [
    { x: b.x + b.w + gap, y: b.y - gap - h },
    { x: b.x + b.w + gap, y: b.y + b.h + gap },
    { x: b.x - gap - w, y: b.y - gap - h },
    { x: b.x - gap - w, y: b.y + b.h + gap },
  ].map((p) => ({ x: Math.min(Math.max(edge, p.x), innerWidth - w - edge), y: Math.min(Math.max(edge, p.y), innerHeight - h - edge) }));
  const blocks = [pal, memo, undoEl].filter((el) => !el.hidden).map((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  const at = candidates.find((p) => !blocks.some((r) => blockedRect(r, p.x, p.y, w, h, gap))) ?? candidates[0]!;
  del.style.left = `${at.x}px`;
  del.style.top = `${at.y}px`;
}
function showChip(i: number, kb: boolean) {
  positionChip(i);
  del.classList.toggle('kb', kb);
  del.hidden = false;
  del.style.pointerEvents = 'auto';
  ui.animate(del, { opacity: [0, 1], scale: [.9, 1] }, ui.reduce ? { duration: 0 } : ui.time('--dur-fast'));
  if (kb) del.focus({ preventScroll: true });
}
function hideChip() {
  del.style.pointerEvents = 'none';
  ui.animate(del, { opacity: 0, scale: .9 }, ui.reduce ? { duration: 0 } : ui.time('--dur-fast'))
    .then(() => { if (!hot) del.hidden = true; });
}
function changeHot(next: typeof hot) {
  const prev = hot;
  hot = next;
  const old = boardEl.querySelectorAll('.ink');
  render();
  if (ui.reduce) return;
  const current = boardEl.querySelectorAll('.ink');
  for (const i of new Set([prev?.i, next?.i])) {
    if (i === undefined) continue;
    const before = old[i]?.querySelectorAll('[stroke-width]');
    current[i]?.querySelectorAll('[stroke-width]').forEach((el, j) => {
      const a = before?.[j]?.getAttribute('stroke-width'), b = el.getAttribute('stroke-width');
      if (a && b && a !== b) ui.fade(el, { strokeWidth: [+a, +b] }, '--dur-fast');
    });
  }
}
function setHot(i: number, kb = false) {
  clearTimeout(hotTimer);
  if (!board.human[i] || board.hidden || editing) return;
  changeHot({ i, kb });
  showChip(i, kb);
}
function clearHot(now = false) {
  clearTimeout(hotTimer);
  if (!hot) return;
  const off = () => { changeHot(null); hideChip(); };
  if (now || hot.kb) off();
  else hotTimer = setTimeout(off, ui.sec('--dur-tip') * 1000);
}
del.addEventListener('mouseenter', () => { clearTimeout(hotTimer); void bridge.invoke('computer:boardHover', { over: true }); });
del.addEventListener('mouseleave', () => { void bridge.invoke('computer:boardHover', { over: false }); clearHot(); });
del.addEventListener('click', () => { if (hot) deleteHuman(hot.i); });
// 消える絵だけを別の層に移す。送信する絵には削除をすぐに反映する。
function fadeOut(index?: number) {
  const svg = boardEl.querySelector('svg');
  if (!svg || ui.reduce) return;
  const layer = svg.cloneNode(false) as SVGSVGElement;
  if (index === undefined) layer.append(...svg.childNodes);
  else {
    const item = svg.querySelectorAll('.ink')[index];
    if (item) layer.append(item);
  }
  layer.classList.add('ov-board');
  boardEl.after(layer);
  ui.fade(layer, { opacity: 0 }).then(() => layer.remove());
}
function deleteHuman(i: number, advance = false) {
  const item = board.human[i];
  if (!item) return;
  history.push({ type: 'del', item, index: i });
  const select = advance ? (board.human[i + 1] ? i : i - 1) : -1;
  const next = board.human.filter((_, k) => k !== i);
  clearHot(true);
  fadeOut(i);
  showUndo('deleted');
  pushInk(next);
  if (select >= 0 && next[select]) setHot(select, true);
}

// pass（下を操作）でも forward された mousemove で書き込みに当たる。枠の内側は当たらず、下のアプリを押せる
function uiPoint(x: number, y: number) {
  return [pal, memo, undoEl, del, cin].some((el) => {
    if (el.hidden) return false;
    const r = el.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  });
}
function hoverAt(x: number, y: number) {
  if (stroke || editing || board.hidden || !board.human.length) return;
  if (uiPoint(x, y)) {
    if (del.matches(':hover')) clearTimeout(hotTimer);
    else if (hot && !hot.kb) clearHot();
    return;
  }
  const i = topInkHit(board.human, { x, y }, size(), style());
  if (i === null) { if (hot && !hot.kb) clearHot(); return; }
  if (!hot || hot.i !== i || hot.kb) setHot(i, false);
  else clearTimeout(hotTimer);
}
addEventListener('mousemove', (e) => hoverAt(e.clientX, e.clientY));

// ---------- 人が描く ----------
const at = (e: PointerEvent) => ({ x: Math.round(e.clientX * 10) / 10, y: Math.round(e.clientY * 10) / 10 });
drawEl.addEventListener('pointerdown', (e) => {
  if (board.mode === 'pass' || e.button !== 0 || editing) return;
  const p = at(e);
  if (board.mode === 'comment') { e.preventDefault(); beginComment(p); return; }
  drawEl.setPointerCapture(e.pointerId);
  start = p;
  clearHot(true);
  hideUndo();
  stroke = board.mode === 'rect' ? { t: 'rect', c: board.color, x: p.x, y: p.y, w: 0, h: 0 } : { t: 'line', c: board.color, pts: [[p.x, p.y]] };
  render();
});
drawEl.addEventListener('pointermove', (e) => {
  if (!stroke || !start) return;
  const p = at(e);
  if (stroke.t === 'rect') {
    stroke = { ...stroke, x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
  } else if (stroke.t === 'line') {
    const last = stroke.pts[stroke.pts.length - 1]!;
    if (Math.hypot(p.x - last[0]!, p.y - last[1]!) < MIN_STEP) return;
    stroke.pts.push([p.x, p.y]);
  }
  render();
});
function finish() {
  if (editing) return;
  const done = stroke;
  stroke = null; start = null;
  if (!done) return;
  if (done.t === 'rect' && (done.w < MIN_STEP || done.h < MIN_STEP)) { render(); return; }
  const index = board.human.length;
  history.push({ type: 'add', index });
  pushInk([...board.human, done]);
}
drawEl.addEventListener('pointerup', finish);
drawEl.addEventListener('pointercancel', finish);

// ---------- コメント ----------
function syncCommentInput() {
  if (!editing) return;
  const { item } = editing;
  const st = style();
  const w = Math.min(st.pillMax, Math.max(pillSize(ctext.placeholder, st).w, pillSize(ctext.value, st).w) + 1);
  cin.style.width = w + 'px';
  ctext.style.height = 'auto';
  const h = Math.max(st.font * 1.3 + 2 * st.padY, ctext.scrollHeight);
  ctext.style.height = h + 'px';
  const { pill, leader } = commentLayout(item.x, item.y, '', st, size(), { w, h });
  cin.style.left = pill.x + 'px';
  cin.style.top = pill.y + 'px';
  cin.style.setProperty('--ring', st.colors[item.c]);
  stroke = { t: 'line', c: item.c, pts: leader };
  render();
}
function beginComment(p: { x: number; y: number }) {
  const hit = topInkHit(board.human, p, size(), style());
  const existing = hit === null ? undefined : board.human[hit];
  clearHot(true);
  hideUndo();
  editing = existing?.t === 'comment'
    ? { index: hit!, item: { ...existing } }
    : { index: board.human.length, item: { t: 'comment', c: board.color, ...p, text: '' } };
  ctext.value = editing.item.text;
  cin.hidden = false;
  syncCommentInput();
  ctext.focus();
  ctext.setSelectionRange(ctext.value.length, ctext.value.length);
}
function endComment(commit: boolean) {
  if (!editing) return;
  const { index, item } = editing;
  editing = null;
  stroke = null;
  cin.hidden = true;
  item.text = ctext.value.trimEnd();
  const prev = board.human[index];
  if (!commit || (prev?.t === 'comment' && item.text === prev.text && item.c === prev.c)) { render(); return; }
  if (!item.text) {
    if (prev) deleteHuman(index);
    else render();
    return;
  }
  history.push(prev ? { type: 'edit', index, prev } : { type: 'add', index });
  const next = board.human.slice();
  next[index] = item;
  pushInk(next);
}
ctext.addEventListener('input', syncCommentInput);
ctext.addEventListener('blur', () => endComment(true));
ctext.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); endComment(true); }
  else if (e.key === 'Escape') { e.preventDefault(); endComment(false); }
  e.stopPropagation();
});

// ---------- キー ----------
function passMode() { void bridge.invoke('computer:boardSet', { mode: 'pass' }); }
function escapeKey() {
  if (editing) { endComment(false); return; }
  if (hot?.kb) { clearHot(true); return; }
  if (board.mode !== 'pass') passMode();
}
function chooseMode(mode: ScreenBoard['mode']) {
  if (editing) endComment(true);
  void bridge.invoke('computer:boardSet', { mode });
}
function keyMode(key: string) {
  const mode = key === 'p' ? 'pencil' : key === 'r' ? 'rect' : key === 'c' ? 'comment' : null;
  if (mode) chooseMode(mode);
}
addEventListener('keydown', (e) => {
  if (editing || board.mode === 'pass' || (stroke && e.key !== 'Escape')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && !e.altKey) { e.preventDefault(); void undoLast(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape') { e.preventDefault(); escapeKey(); return; }
  if (e.key === 'Tab' && board.human.length) {
    e.preventDefault();
    const dir = e.shiftKey ? -1 : 1;
    const cur = hot?.kb ? hot.i : (dir > 0 ? -1 : 0);
    const next = (cur + dir + board.human.length) % board.human.length;
    setHot(next, true);
    return;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && hot?.kb) { e.preventDefault(); deleteHuman(hot.i, true); return; }
  if (!e.shiftKey && ['p', 'r', 'c'].includes(e.key.toLowerCase())) { e.preventDefault(); keyMode(e.key.toLowerCase()); }
});
bridge.on('computer:boardEscape', () => escapeKey());

/**
 * 写した画面に、今見えている書き込み（隠しているときは人の線だけ）を焼き込み、絵と縮み絵を作って本体へ返す。
 * 写しが無い（null）ときは、この窓の大きさの無地（--c-bg）の地に焼き込む
 */
async function compose(seq: number, shot: Uint8Array | null, human: ScreenInk[] = board.human) {
  const bmp = shot ? await createImageBitmap(new Blob([shot as BlobPart], { type: 'image/png' })) : null;
  const W = bmp?.width ?? Math.max(1, Math.round(innerWidth * devicePixelRatio));
  const H = bmp?.height ?? Math.max(1, Math.round(innerHeight * devicePixelRatio));
  const layers = { ai: board.hidden ? [] : board.ai, human, detail: board.detail, numbered: false, activeIndex: null };
  const svg = boardSvg(layers, size(), style(), { w: W, h: H });
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d')!;
  if (bmp) { g.drawImage(bmp, 0, 0); bmp.close(); }
  else { g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--c-bg').trim(); g.fillRect(0, 0, W, H); }
  g.drawImage(img, 0, 0, W, H);
  const png = await toPng(canvas);
  // 縮み絵は人の線の周り（元の絵の縦横比。05-annotation の 05-4）
  const k = W / innerWidth;
  const st = style();
  const box = union(human.map((item) => inkBox(item, st, size())));
  const crop = thumbCrop(box && { x: box.x * k, y: box.y * k, w: box.w * k, h: box.h * k }, W, H);
  const th = document.createElement('canvas');
  th.height = Math.min(THUMB_HEIGHT, Math.round(crop.h));
  th.width = Math.max(1, Math.round(crop.w * th.height / Math.max(1, crop.h)));
  th.getContext('2d')!.drawImage(canvas, crop.x, crop.y, crop.w, crop.h, 0, 0, th.width, th.height);
  const thumb = await toPng(th);
  await bridge.invoke('computer:boardPicture', { seq, png, thumb });
}
function toPng(c: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => c.toBlob((b) => {
    if (!b) { reject(new Error('toBlob')); return; }
    void b.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
  }, 'image/png'));
}

// ---------- パレット ----------
// 乗っている間だけ窓が入力を受ける（離れたら下のアプリへ通す）
for (const el of [pal, memo, undoEl]) {
  el.addEventListener('mouseenter', () => { void bridge.invoke('computer:boardHover', { over: true }); });
  el.addEventListener('mouseleave', () => { void bridge.invoke('computer:boardHover', { over: false }); });
}
pal.addEventListener('mousedown', (e) => {
  if (editing && (e.target as HTMLElement).closest('[data-color]')) e.preventDefault();
});
pal.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLElement>('button');
  if (!btn) return;
  if (btn.dataset.mode) chooseMode(btn.dataset.mode as ScreenBoard['mode']);
  else if (btn.dataset.color) {
    const color = btn.dataset.color as ScreenColor;
    void bridge.invoke('computer:boardSet', { color });
    if (editing) {
      editing.item.c = color;
      syncCommentInput();
    }
  } else if (btn === eye) {
    if (eye.getAttribute('aria-disabled') === 'true') return;
    void bridge.invoke('computer:boardSet', { hidden: !board.hidden });
  } else if (btn.id === 'close') {
    clearHot(true);
    hideUndo();
    closing = true;
    fadeOut();
    void bridge.invoke('computer:boardClear', undefined).then((had) => {
      closing = false;
      if (!had) return;
      history.push({ type: 'close' });
      showUndo('cleared', true);
    });
  }
});
document.querySelector('#send')!.addEventListener('click', () => { void bridge.invoke('computer:boardSend', undefined); });
addEventListener('resize', () => { render(); if (hot) positionChip(hot.i); if (editing) syncCommentInput(); });

bridge.on('computer:mark', (m) => { void draw(m); });
bridge.on('computer:point', (p) => { void point(p); });
bridge.on('computer:board', (b) => apply(b));
