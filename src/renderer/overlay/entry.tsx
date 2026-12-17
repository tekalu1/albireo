import { Albireo } from '../foundation';
import type { OperateMark } from '@shared/computer';
import type { Settings } from '@shared/settings';
import './overlay.css';

const { ui, i18n } = Albireo();
const bridge = window.albireo;
const ghost = document.querySelector<HTMLElement>('#gh')!;
const light = document.querySelector<HTMLElement>('#hl')!;
const params = new URLSearchParams(location.search);
const media = matchMedia('(prefers-color-scheme: light)');
let theme: Settings['theme'] = 'dark';
let generation = 0;

ghost.innerHTML = ui.ghostSVG() + '<span class="tag"><span data-icon="sparkle"></span><span data-i18n="tag.ai"></span></span>';
ui.mount();
function applyTheme() {
  document.documentElement.dataset.theme = params.get('theme') ||
    (theme === 'system' ? (media.matches ? 'light' : 'dark') : theme);
}
function configure(s:Settings) {
  theme = s.theme;
  applyTheme();
  ui.setSound(s.sound);
  i18n.setLang(params.get('lang') === 'en' ? 'en' : params.get('lang') === 'ja' ? 'ja' : s.lang);
}
media.addEventListener('change',applyTheme);
bridge.on('settings:changed',configure);
void bridge.invoke('settings:get',undefined).then(configure);

const wait = (beats:number) => new Promise<void>(r => setTimeout(r,ui.sec('--dur-beat') * beats * 1000));
async function draw(mark:OperateMark|null) {
  const seq = ++generation;
  if (!mark?.rect) {
    ui.unspot(light);
    ui.fade(ghost,{opacity:0},'--dur-base');
    return;
  }
  const r = mark.rect;
  const pad = ui.num('--sp-1');
  const box = {
    x:r.x-pad, y:r.y-pad,
    w:r.w + 2*pad, h:r.h + 2*pad,
  };
  if (getComputedStyle(ghost).opacity === '0') {
    ui.animate(ghost,{
      x:Math.min(innerWidth,Math.max(0,Number(params.get('startX') ?? innerWidth))),
      y:Math.min(innerHeight,Math.max(0,Number(params.get('startY') ?? innerHeight))),
    },{duration:0});
  }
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

bridge.on('computer:mark',m => { void draw(m); });
