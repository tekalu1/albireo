// 星のキャラの影の見比べ（tests/shots/orb-glow-shots.mjs が ALBIREO_SMOKE_DIR と ALBIREO_ORB_SHOTS を付けて起動する）。
// 煙試験と同じく、メインの窓を不透明度 0・入力は下へ通す形で出し、自前の窓の capturePage だけで撮る（人の窓・OS の入力は触らない）。
// 案（--sh-orb-art の値）と地（body の背景）を html・body の style で差し替え、星の形・ON の状態で 1 枚ずつ撮って終わる。
// 撮った絵と星の場所（DIP）は ALBIREO_ORB_SHOTS のフォルダーへ。並べた比べの絵は tests/shots/orb-glow-grid.py が作る。
// ALBIREO_ORB_REAL を付けると実画面で撮る（runOrbReal：見える形で出し、後ろに白い窓を置いて画面ごと撮る）。
import { app, BrowserWindow, desktopCapturer, screen } from 'electron';
import { makeClickThrough } from './windows/mouse';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sendTo } from './ipc/handle';
import { loadSettings } from './store/settings';
import type { Look } from '@shared/settings';
import { setAppState } from './app-ipc';
import { setMainMode, TOP_LEVEL } from './windows/main-window';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 隠した窓は撮るときにだけ描き直すので、最初の 1 枚は前の絵のことがある。1 枚捨ててから撮る */
async function capture(w: BrowserWindow): Promise<Electron.NativeImage> {
  await w.webContents.capturePage();
  await sleep(150);
  return w.webContents.capturePage();
}

/** --sh-orb-art を html と body（data-look の解き直し・tokens.looks.css）の両方で差し替える。null は外してトークンの値へ戻す */
const setArt = (value: string | null): string => value === null
  ? `for (const e of [document.documentElement, document.body]) e.style.removeProperty('--sh-orb-art')`
  : `for (const e of [document.documentElement, document.body]) e.style.setProperty('--sh-orb-art', ${JSON.stringify(value)})`;

type Plan = {
  /** 案の名前 → --sh-orb-art（null はトークンの値のまま） */
  variants: Record<string, { dark: string | null; state?: 'on' | 'off' | 'listening' | 'thinking' | 'operating' | 'speaking'; size?: 's' | 'm' | 'l'; hover?: boolean; look?: Look }>;
  /** 地の名前 → CSS の background（{img} は写真の data: URL に置き換える） */
  grounds: Record<string, string>;
  /** 写真風の地の画像（PNG・JPEG のファイル） */
  photo?: string;
  /** キャラの見た目の色（body の data-look：gold・plat・amber）。省くと設定のまま */
  look?: Look;
  /** 比較用に球の背景だけを外す */
  hideDisc?: boolean;
};

export async function runOrbShots(win: BrowserWindow, dir: string, planFile: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  const plan = JSON.parse(readFileSync(planFile, 'utf8')) as Plan;
  if (process.env.ALBIREO_ORB_REAL) return runOrbReal(win, dir, plan, Number(process.env.ALBIREO_ORB_SHIFT ?? 0) || 0);
  const img = plan.photo ? `data:image/${plan.photo.endsWith('.png') ? 'png' : 'jpeg'};base64,${readFileSync(plan.photo).toString('base64')}` : '';
  const js = <T = unknown>(code: string) => win.webContents.executeJavaScript(code) as Promise<T>;
  const M = 'window.__albireoMain';
  const log: string[] = [];
  const shots: { file: string; theme: string; variant: string; ground: string; value: string }[] = [];
  try {
    await new Promise<void>((r) => (win.webContents.isLoading() ? win.webContents.once('did-finish-load', () => r()) : r()));
    await sleep(1500);
    setMainMode('orb');
    await js(`${M}.stopAll(); ${M}.setOff(false, { silent: true }); ${M}.setMuted(false, { silent: true })`);
    setAppState({ state: 'on', where: null });
    await sleep(1200);
    const orb = await js<{ x: number; y: number; w: number; h: number }>(`(() => { const r = document.querySelector('.res-a .b-orb').getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
    const size = win.getContentBounds();
    if (plan.hideDisc) {
      // 次の settings:changed で色と一緒に背景も読み直す。
      await js("document.querySelector('.res-a .b-orb').style.setProperty('--art-disc', 'initial'); delete document.body.dataset.look");
    }
    {
      const theme = 'dark';
      for (const [variant, v] of Object.entries(plan.variants)) {
        const value = v.dark;
        const state = v.state ?? 'on';
        await js(`${M}.setOff(${state === 'off'}, { silent: true })`);
        const settings = loadSettings();
        const look = v.look ?? plan.look ?? settings.character.look;
        const size = v.size ?? settings.character.size;
        sendTo(win, 'settings:changed', { ...settings, character: { ...settings.character, look, size } });
        win.webContents.sendInputEvent({
          type: 'mouseMove',
          x: v.hover ? Math.round(orb.x + orb.w / 2) : 2,
          y: v.hover ? Math.round(orb.y + orb.h / 2) : 2,
        });
        if (state !== 'off') setAppState({ state, where: state === 'operating' ? 'browser' : null });
        await sleep(1100);
        await js(setArt(value));
        const used = await js<string>(`getComputedStyle(document.querySelector('.res-a .b-orb canvas')).filter`);
        for (const [ground, bg] of Object.entries(plan.grounds)) {
          const css = bg.replace('{img}', img);
          await js(`document.body.style.background = ${JSON.stringify(css)}`);
          await sleep(400);
          const file = `${theme}--${variant}--${ground}.png`;
          writeFileSync(join(dir, file), (await capture(win)).toPNG());
          shots.push({ file, theme, variant, ground, value: used });
        }
        log.push(`${theme} ${variant} (look=${await js<string>('document.body.dataset.look ?? "-"')}): ${used}`);
      }
      await js(`${setArt(null)}; document.body.style.background = ''`);
    }
    writeFileSync(join(dir, 'shots.json'), JSON.stringify({ window: { w: size.width, h: size.height }, orb, shots }, null, 2));
    log.push('done');
  } catch (e) {
    log.push(`error=${(e as Error).stack}`);
  }
  writeFileSync(join(dir, 'shots.txt'), log.join('\n') + '\n');
  app.quit();
}

/** 実画面で撮るとき、星の中心から切り出す半分の幅（DIP）。白い窓はこれより広く置く */
const REAL_HALF = 100;
const WHITE_HALF = { w: 280, h: 220 };

/**
 * 実画面で撮る（--real）。星の窓を見える形（不透明度 1）にして、入力は下へ通したまま・焦点は取らずに出し、
 * 後ろに中身の無い白い窓を置いて、画面ごと撮った絵（desktopCapturer）から星の周りだけを切り出して保存する。
 * 人の窓は動かさない・閉じない。shift は角から左へずらす DIP（角に別の Albireo が居るとき）。
 */
async function runOrbReal(win: BrowserWindow, dir: string, plan: Plan, shift: number): Promise<void> {
  const js = <T = unknown>(code: string) => win.webContents.executeJavaScript(code) as Promise<T>;
  const M = 'window.__albireoMain';
  const log: string[] = [];
  let white: BrowserWindow | null = null;
  try {
    await new Promise<void>((r) => (win.webContents.isLoading() ? win.webContents.once('did-finish-load', () => r()) : r()));
    await sleep(1500);
    setMainMode('orb');
    await js(`${M}.stopAll(); ${M}.setOff(false, { silent: true }); ${M}.setMuted(false, { silent: true })`);
    setAppState({ state: 'on', where: null });
    const b = win.getBounds();
    win.setBounds({ x: b.x - shift, y: b.y, width: b.width, height: b.height });
    const wb = win.getBounds();
    const r = await js<{ x: number; y: number; w: number; h: number }>(`(() => { const r = document.querySelector('.res-a .b-orb').getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
    const cx = Math.round(wb.x + r.x + r.w / 2), cy = Math.round(wb.y + r.y + r.h / 2);
    const d = screen.getDisplayNearestPoint({ x: cx, y: cy });
    // 白い窓：星の後ろ。下は作業領域の下端まで（タスクバーに掛けない）
    const bottom = Math.min(cy + WHITE_HALF.h, d.workArea.y + d.workArea.height);
    white = new BrowserWindow({
      x: cx - WHITE_HALF.w, y: cy - WHITE_HALF.h, width: WHITE_HALF.w * 2, height: bottom - (cy - WHITE_HALF.h),
      frame: false, resizable: false, skipTaskbar: true, focusable: false, show: false, backgroundColor: '#ffffff', title: '白い窓',
    });
    makeClickThrough(white);
    white.showInactive();
    win.setOpacity(1);
    win.setAlwaysOnTop(true, TOP_LEVEL);
    win.moveTop();
    await sleep(1500);
    const sf = d.scaleFactor;
    const size = { width: Math.round(d.size.width * sf), height: Math.round(d.size.height * sf) };
    {
      const theme = 'dark';
      for (const [variant, v] of Object.entries(plan.variants)) {
        const value = v.dark;
        await js(setArt(value));
        await sleep(1200);
        const src = (await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size }))
          .find((s) => s.display_id === String(d.id)) ?? null;
        if (!src) throw new Error('no screen source');
        const img = src.thumbnail;
        const k = img.getSize().width / d.size.width; // 実際の画素 / DIP
        // 下は作業領域の下端まで（タスクバーを写さない）。キャラの絵は窓の mask で星の中心から約 51 DIP までに消える
        const crop = img.crop({
          x: Math.round((cx - d.bounds.x - REAL_HALF) * k), y: Math.round((cy - d.bounds.y - REAL_HALF) * k),
          width: Math.round(REAL_HALF * 2 * k), height: Math.round((REAL_HALF + bottom - cy) * k),
        });
        writeFileSync(join(dir, `real-${theme}-${variant}.png`), crop.toPNG());
        log.push(`${theme} ${variant}: ${await js<string>(`getComputedStyle(document.querySelector('.res-a .b-orb canvas')).filter`)} (scale ${k.toFixed(3)})`);
      }
      await js(setArt(null));
    }
    log.push('done');
  } catch (e) {
    log.push(`error=${(e as Error).stack}`);
  }
  white?.destroy();
  writeFileSync(join(dir, 'shots.txt'), log.join('\n') + '\n');
  app.quit();
}
