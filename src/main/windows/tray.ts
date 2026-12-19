/// <reference types="electron-vite/node" />
// 通知領域（タスクトレイ。Mac はメニューバー）のアイコンと、終了の入口のメニュー。持ち主：単位 A。
// 左クリックでパネルを開く・閉じる。右クリック（と星の右クリック）で同じメニューを出す。
// アイコンはアイコンの担当（I）が作る resources/tray/（作り方は build/icon-src/make.py）。
import { app, Menu, nativeImage, Tray, type BrowserWindow } from 'electron';
import { readFileSync } from 'node:fs';
import trayIco from '../../../resources/tray/tray.ico?asset';
import trayPng from '../../../resources/tray/tray.png?asset';
import trayPng2x from '../../../resources/tray/tray@2x.png?asset';
import macPng from '../../../resources/tray/trayTemplate.png?asset';
import macPng2x from '../../../resources/tray/trayTemplate@2x.png?asset';
import { loadSettings } from '../store/settings';
import { stopAll } from '../stop-all';
import { sendTo } from '../ipc/handle';
import { bringFront, getMainMode, getMainWindow, goHome, isAtHome, isBehind, isHidden, setHidden, setMainMode } from './main-window';
import { openPageWindow } from '../settings/windows';

const LABELS = {
  ja: {
    open: 'パネルを開く', close: 'パネルを閉じる', home: '元の位置に戻す', hide: '一時的に隠す', show: '表示する',
    settings: '設定', micOff: 'マイクを切る', micOn: 'マイクを入れる', quit: 'Albireo を終了',
  },
  en: {
    open: 'Open panel', close: 'Close panel', home: 'Move back to the corner', hide: 'Hide for now', show: 'Show',
    settings: 'Settings', micOff: 'Turn off mic', micOn: 'Turn on mic', quit: 'Quit Albireo',
  },
} as const;

let tray: Tray | null = null;
/** 画面が知らせるマイクと ON/OFF の今（メニューの文言に使う） */
let ui = { muted: false, off: false };

export function setMenuState(next: { muted: boolean; off: boolean }): void {
  ui = next;
}

/** 更新の行（先頭に出す）。持ち主は update/index.ts が setUpdateMenu で渡す（tray が update を読み込まないため） */
export type TrayUpdateRow = { id: string; label: string; checked?: boolean; run: () => void };
let updateMenu: ((lang: 'ja' | 'en') => TrayUpdateRow[]) | null = null;
export function setUpdateMenu(fn: ((lang: 'ja' | 'en') => TrayUpdateRow[]) | null): void {
  updateMenu = fn;
}

/** Windows は倍率ごとの大きさを持つ ICO。Mac は黒＋透明のテンプレート（メニューバーの色に OS が合わせる） */
function trayImage(): string | Electron.NativeImage {
  // ICO は 16・20・24・32・48 を描き分け済み。縮めずにそのまま渡し、倍率に合う大きさを OS が選ぶ
  if (process.platform === 'win32') return trayIco;
  // resources/ は electron-vite がコピーせず元の場所を指すので、@2x は同じフォルダーに並んだまま。念のため両方を明示して足す
  const mac = process.platform === 'darwin';
  const img = nativeImage.createEmpty();
  img.addRepresentation({ scaleFactor: 1, buffer: nativeImage.createFromPath(mac ? macPng : trayPng).toPNG() });
  img.addRepresentation({ scaleFactor: 2, buffer: nativeImage.createFromPath(mac ? macPng2x : trayPng2x).toPNG() });
  if (mac) img.setTemplateImage(true);
  return img;
}

/** smoke が確かめる：トレイの画像が読めたか */
export function trayIconLoaded(): boolean {
  const img = trayImage();
  return !(typeof img === 'string' ? nativeImage.createFromPath(img) : img).isEmpty();
}

/**
 * smoke の見本用：ICO の中の大きさごとの画像（Windows は倍率 ×1・×1.25・×1.5・×2 に 16・20・24・32 を選ぶ）と、
 * Mac のテンプレートの ×1・×2 を data URL で返す
 */
export function trayPreview(): { win: Array<{ px: number; url: string }>; mac: string[] } {
  const ico = readFileSync(trayIco);
  const win = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => {
    const e = 6 + i * 16;
    const px = ico[e] || 256;
    const data = ico.subarray(ico.readUInt32LE(e + 12), ico.readUInt32LE(e + 12) + ico.readUInt32LE(e + 8));
    const url = data.subarray(1, 4).toString() === 'PNG' ? `data:image/png;base64,${data.toString('base64')}` : '';
    return { px, url };
  }).filter((f) => f.url).sort((a, b) => a.px - b.px);
  return { win, mac: [macPng, macPng2x].map((p) => nativeImage.createFromPath(p).toDataURL()) };
}

const togglePanel = () => setMainMode(getMainMode() === 'panel' ? 'orb' : 'panel');
/** トレイの左クリック：後ろへ回した画面は前へ戻す。隠していれば戻す。そうでなければ開く・閉じる（モックの tray） */
function onTrayClick(): void {
  if (getMainMode() === 'panel' && isBehind()) { bringFront(); return; }
  if (isHidden()) { setHidden(false); return; }
  togglePanel();
}

/** 動いている作業・声・PC 操作を止め（借りたマウスも返す）、アプリを終える。確認は出さない */
export function quitApp(): void {
  stopAll('quit');
  tray?.destroy();
  tray = null;
  app.quit();
}

/** 今の言語と状態でメニューを作る（開くたびに作り直す） */
export function buildMenu(lang = loadSettings().lang): Menu {
  const L = LABELS[lang] ?? LABELS.ja;
  const open = getMainMode() === 'panel';
  // 更新の行はモックと同じくメニューの先頭。あるときだけ、その下に区切りを入れる
  const top = (updateMenu?.(lang === 'en' ? 'en' : 'ja') ?? []).map((r) => (
    r.checked !== undefined
      ? { id: r.id, label: r.label, type: 'checkbox' as const, checked: r.checked, click: r.run }
      : { id: r.id, label: r.label, click: r.run }
  ));
  return Menu.buildFromTemplate([
    ...top,
    ...(top.length ? [{ type: 'separator' as const }] : []),
    { id: 'panel', label: open ? L.close : L.open, click: togglePanel },
    { type: 'separator' },
    // 置き場（承認済み 2026-12-18）：元の位置に戻す（もう定位置なら押せない）・一時的に隠す / 表示する
    { id: 'home', label: L.home, enabled: !isAtHome(), click: goHome },
    { id: 'hide', label: isHidden() ? L.show : L.hide, click: () => setHidden(!isHidden()) },
    { type: 'separator' },
    { id: 'settings', label: L.settings, click: () => openPageWindow('settings') },
    {
      id: 'mic', label: ui.muted ? L.micOn : L.micOff, enabled: !ui.off,
      click: () => { const w = getMainWindow(); if (w) sendTo(w, 'win:menuAction', { action: 'mic' }); },
    },
    { type: 'separator' },
    { id: 'quit', label: L.quit, click: quitApp },
  ]);
}

/** 星の右クリック：同じメニューを星の窓の上に出す */
export function popupMenu(win: BrowserWindow | null): void {
  buildMenu().popup(win && !win.isDestroyed() ? { window: win } : {});
}

export function createTray(): void {
  if (tray) return;
  tray = new Tray(trayImage());
  tray.setToolTip('Albireo');
  tray.on('click', onTrayClick);
  tray.on('right-click', () => tray?.popUpContextMenu(buildMenu()));
}
