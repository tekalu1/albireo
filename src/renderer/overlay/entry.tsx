// 外のアプリの上の透明な窓（画面の一時ホワイトボード）。本体は src/main/computer/overlay.ts。
// - 要素の操作の光の枠（computer:mark）と、AI の指差し（computer:point。ゴーストのカーソルが滑って光の枠で示す）
// - 書き込み（computer:board）: AI の印と人の線を 1 枚の SVG に描く（形は @shared/screen-board、色と太さはトークン）
// - 上の中央のパレット: 下を操作・えんぴつ・枠・8 色・隠す・消去と、人が描いたときの「画面メモを添付」の札
// 人が線を描き終えるたびに、本体が写した画面に線を焼き込んだ絵と縮み絵を作って返す（次の送信に添える）
import { Albireo } from '../foundation';
import { SCREEN_COLORS, type OperateMark, type ScreenBoard, type ScreenColor, type ScreenInk } from '@shared/computer';
import { boardSvg, inkBox, thumbCrop, union, type BoardStyle } from '@shared/screen-board';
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
function configure(s:Settings) {
  ui.setSound(s.sound);
  i18n.setLang(params.get('lang') === 'en' ? 'en' : params.get('lang') === 'ja' ? 'ja' : s.lang);
  syncPalette();
}
bridge.on('settings:changed',configure);
void bridge.invoke('settings:get',undefined).then(configure);

const wait = (beats:number) => new Promise<void>(r => setTimeout(r,ui.sec('--dur-beat') * beats * 1000));

// ---------- 光の枠とゴースト（要素の操作・指差し） ----------
function startGhost() {
  if (getComputedStyle(ghost).opacity === '0') {
    ui.animate(ghost,{
      x:Math.min(innerWidth,Math.max(0,Number(params.get('startX') ?? innerWidth))),
      y:Math.min(innerHeight,Math.max(0,Number(params.get('startY') ?? innerHeight))),
    },{duration:0});
  }
}
function padded(r:{x:number;y:number;w:number;h:number}) {
  const pad = ui.num('--sp-1');
  return { x:r.x-pad, y:r.y-pad, w:r.w + 2*pad, h:r.h + 2*pad };
}
function release() {
  ui.unspot(light);
  ui.fade(ghost,{opacity:0},'--dur-base');
}
async function draw(mark:OperateMark|null) {
  const seq = ++generation;
  if (!mark?.rect) { release(); return; }
  const box = padded(mark.rect);
  startGhost();
  setTag(null);
  ui.spot(light,box);
  ui.fade(ghost,{opacity:1},'--dur-base');
  await ui.move(ghost,{x:box.x+box.w*.6,y:box.y+box.h*.55},'glide');
  if (seq !== generation) return;
  await wait(.3);
  if (seq !== generation) return;
  await ui.ghostClick(ghost);
  await wait(.8);
  if (seq === generation) void draw(null);
}
/** ゴーストの札の文（指差しの label。無ければ Albireo） */
function setTag(label:string|null) {
  const who = ghost.querySelector<HTMLElement>('.who');
  if (!who) return;
  if (label) { who.removeAttribute('data-i18n'); who.textContent = label; }
  else { who.dataset.i18n = 'tag.ai'; who.textContent = i18n.t('tag.ai'); }
}
/**
 * 指差し: ゴーストが滑って指し、光の枠で示す。消すのは本体（POINT_MS の後の null）。
 * bare は声に合わせた指差し（focusAi）。印にはもう番号の札があるので、ゴーストの札を隠して矢印だけを滑らせ、押す動きもしない
 */
async function point(p:{x:number;y:number;w:number;h:number;label?:string;bare?:boolean;spot?:boolean}|null) {
  const seq = ++generation;
  if (!p) { release(); setTag(null); ghost.classList.remove('bare'); return; }
  const box = padded(p);
  startGhost();
  ghost.classList.toggle('bare', !!p.bare);
  setTag(p.label ?? null);
  const showSpot = (!p.bare || !!p.spot) && (p.w > 0 || p.h > 0);
  if (showSpot) ui.spot(light,box); else ui.unspot(light);
  ui.fade(ghost,{opacity:1},'--dur-base');
  const gx = p.bare && !p.spot && p.w > 0 ? Math.max(ui.num('--sp-1'), p.x - ui.num('--sp-3')) : p.x + p.w/2;
  const gy = p.bare && !p.spot && p.h > 0 ? p.y + Math.min(p.h * .38, ui.num('--sp-7')) : p.y + p.h/2;
  await ui.move(ghost,{x:gx,y:gy},'glide');
  if (seq === generation && !p.bare) await ui.ghostClick(ghost);
}

// ---------- 書き込み ----------
let board: ScreenBoard = { ai: [], human: [], mode: 'pass', color: 'red', hidden: false, palette: false };
/** 描いている途中の線（離すまで本体へ送らない） */
let stroke: ScreenInk | null = null;
let start: { x: number; y: number } | null = null;

function style(): BoardStyle {
  const cs = getComputedStyle(document.documentElement);
  const v = (name:string) => cs.getPropertyValue(name).trim();
  return {
    colors: Object.fromEntries(SCREEN_COLORS.map((c) => [c, v(`--c-mk-${c}`)])) as Record<ScreenColor, string>,
    paper: v('--c-mk-paper'), edge: v('--c-mk-edge'), text: v('--c-mk-text'),
    stroke: ui.num('--sz-mk-stroke'), halo: ui.num('--sz-mk-halo'), rim: ui.num('--sz-mk-rim'), head: ui.num('--sz-mk-head'),
    font: ui.num('--fs-mk'), padX: ui.num('--sp-2'), padY: ui.num('--sp-1'), radius: ui.num('--r-md'), gap: ui.num('--sp-2'),
    ring: ui.num('--sz-mk-ring'), pillMax: ui.num('--sz-mk-pill'), family: v('--font'),
    aiPad: ui.num('--sz-mk-pad'), dim: ui.num('--op-mk-dim'), calm: ui.num('--op-mk-calm'),
  };
}
const humanNow = () => (stroke ? [...board.human, stroke] : board.human);
function render() {
  // 線の印があるときは番号の札を付け、声で指している印（activeIndex）のほかを薄くする
  boardEl.innerHTML = boardSvg({ ai: board.ai, human: humanNow(), activeIndex: board.activeIndex ?? null, numbered: board.ai.some((m) => m.shape !== 'point') },
    { w: innerWidth, h: innerHeight }, style());
}

let palShown = false, memoShown = false;
function syncPalette() {
  for (const b of pal.querySelectorAll<HTMLElement>('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === board.mode));
  for (const b of colorsEl.querySelectorAll<HTMLElement>('[data-color]')) b.setAttribute('aria-pressed', String(b.dataset.color === board.color));
  eye.setAttribute('aria-pressed', String(board.hidden));
  eye.dataset.i18nLabel = board.hidden ? 'board.show' : 'board.hide';
  const icon = board.hidden ? 'eye-off' : 'eye';
  if (eye.dataset.icon !== icon) { eye.dataset.icon = icon; ui.swapIcon(eye, icon); }
  i18n.apply(pal);
  if (board.palette !== palShown) { palShown = board.palette; void (palShown ? ui.show(pal) : ui.hide(pal)); }
  const wantMemo = board.human.length > 0;
  if (wantMemo !== memoShown) { memoShown = wantMemo; void (memoShown ? ui.show(memo) : ui.hide(memo)); }
}
let lastHidden = false;
function apply(next: ScreenBoard) {
  board = next;
  drawEl.hidden = board.mode === 'pass';
  if (board.mode === 'pass') { stroke = null; start = null; }
  render();
  if (board.hidden !== lastHidden) {
    lastHidden = board.hidden;
    ui.fade(boardEl, { opacity: board.hidden ? ui.num('--op-mk-hidden') : 1 }, '--dur-base');
  }
  syncPalette();
}

// ---------- 人が描く ----------
const at = (e: PointerEvent) => ({ x: Math.round(e.clientX * 10) / 10, y: Math.round(e.clientY * 10) / 10 });
drawEl.addEventListener('pointerdown', (e) => {
  if (board.mode === 'pass' || e.button !== 0) return;
  drawEl.setPointerCapture(e.pointerId);
  const p = at(e);
  start = p;
  stroke = board.mode === 'rect' ? { t: 'rect', c: board.color, x: p.x, y: p.y, w: 0, h: 0 } : { t: 'line', c: board.color, pts: [[p.x, p.y]] };
  render();
});
drawEl.addEventListener('pointermove', (e) => {
  if (!stroke || !start) return;
  const p = at(e);
  if (stroke.t === 'rect') {
    stroke = { ...stroke, x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
  } else {
    const last = stroke.pts[stroke.pts.length - 1]!;
    if (Math.hypot(p.x - last[0]!, p.y - last[1]!) < MIN_STEP) return;
    stroke.pts.push([p.x, p.y]);
  }
  render();
});
function finish() {
  const done = stroke;
  stroke = null; start = null;
  if (!done) return;
  // 押しただけ（動かしていない枠）は捨てる
  if (done.t === 'rect' && (done.w < MIN_STEP || done.h < MIN_STEP)) { render(); return; }
  board = { ...board, human: [...board.human, done] };
  render();
  syncPalette();
  void bridge.invoke('computer:boardInk', { human: board.human }).then(({ seq, shot }) => {
    // 画面の写しが取れない（画面収録の許可が無い・写しが空）ときも、線だけを無地の地に焼き込んで添える（何を指したかは伝わる）
    void compose(seq, shot).catch((error) => console.warn('[overlay] compose failed', error));
  });
}
drawEl.addEventListener('pointerup', finish);
drawEl.addEventListener('pointercancel', finish);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && board.mode !== 'pass') void bridge.invoke('computer:boardSet', { mode: 'pass' }); });

/**
 * 写した画面に、今見えている書き込み（隠しているときは人の線だけ）を焼き込み、絵と縮み絵を作って本体へ返す。
 * 写しが無い（null）ときは、この窓の大きさの無地（--c-bg）の地に焼き込む
 */
async function compose(seq: number, shot: Uint8Array | null) {
  const bmp = shot ? await createImageBitmap(new Blob([shot as BlobPart], { type: 'image/png' })) : null;
  const W = bmp?.width ?? Math.max(1, Math.round(innerWidth * devicePixelRatio));
  const H = bmp?.height ?? Math.max(1, Math.round(innerHeight * devicePixelRatio));
  const layers = { ai: board.hidden ? [] : board.ai, human: board.human, numbered: false, activeIndex: null };
  const svg = boardSvg(layers, { w: innerWidth, h: innerHeight }, style(), { w: W, h: H });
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
  const box = union(board.human.map(inkBox));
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
for (const el of [pal, memo]) {
  el.addEventListener('mouseenter', () => { void bridge.invoke('computer:boardHover', { over: true }); });
  el.addEventListener('mouseleave', () => { void bridge.invoke('computer:boardHover', { over: false }); });
}
pal.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLElement>('button');
  if (!btn) return;
  if (btn.dataset.mode) void bridge.invoke('computer:boardSet', { mode: btn.dataset.mode as ScreenBoard['mode'] });
  else if (btn.dataset.color) void bridge.invoke('computer:boardSet', { color: btn.dataset.color as ScreenColor });
  else if (btn === eye) void bridge.invoke('computer:boardSet', { hidden: !board.hidden });
  else if (btn.id === 'wipe') void bridge.invoke('computer:boardClear', undefined);
});
document.querySelector('#send')!.addEventListener('click', () => { void bridge.invoke('computer:boardSend', undefined); });
addEventListener('resize', render);

bridge.on('computer:mark',m => { void draw(m); });
bridge.on('computer:point',p => { void point(p); });
bridge.on('computer:board',b => apply(b));
