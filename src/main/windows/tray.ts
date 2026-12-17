/// <reference types="electron-vite/node" />
// 通知領域（タスクトレイ。Mac はメニューバー）のアイコンと、終了の入口のメニュー。持ち主：単位 A。
// 左クリックでパネルを開く・閉じる。右クリック（と星の右クリック）で同じメニューを出す。
// 仮のアイコン：build/icon.png（今の星の印）を縮めて使う。アイコンの担当（I）のトレイ用の画像が入ったら差し替える。
import { app, Menu, nativeImage, Tray, type BrowserWindow } from 'electron';
import iconPath from '../../../build/icon.png?asset';
import { loadSettings } from '../store/settings';
import { stopAll } from '../stop-all';
import { sendTo } from '../ipc/handle';
import { getMainMode, getMainWindow, setMainMode } from './main-window';
import { openPageWindow } from '../settings/windows';

const LABELS = {
  ja: { open: 'パネルを開く', close: 'パネルを閉じる', settings: '設定', micOff: 'マイクを切る', micOn: 'マイクを入れる', quit: 'Albireo を終了' },
  en: { open: 'Open panel', close: 'Close panel', settings: 'Settings', micOff: 'Turn off mic', micOn: 'Turn on mic', quit: 'Quit Albireo' },
} as const;

let tray: Tray | null = null;
/** 画面が知らせるマイクと ON/OFF の今（メニューの文言に使う） */
let ui = { muted: false, off: false };

export function setMenuState(next: { muted: boolean; off: boolean }): void {
  ui = next;
}

function trayImage(): Electron.NativeImage {
  const src = nativeImage.createFromPath(iconPath);
  const img = nativeImage.createEmpty();
  for (const [scaleFactor, px] of [[1, 16], [1.25, 20], [1.5, 24], [2, 32]] as const) {
    img.addRepresentation({ scaleFactor, buffer: src.resize({ width: px, height: px, quality: 'best' }).toPNG() });
  }
  return img;
}

const togglePanel = () => setMainMode(getMainMode() === 'panel' ? 'orb' : 'panel');

/** 動いている作業・声・PC 操作を止め（借りたマウスも返す）、アプリを終える。確認は出さない */
export function quitApp(): void {
  stopAll();
  tray?.destroy();
  tray = null;
  app.quit();
  // 終わりの片付け（before-quit）が戻らなくても、残らずに終える
  setTimeout(() => app.exit(0), 5000);
}

/** 今の言語と状態でメニューを作る（開くたびに作り直す） */
export function buildMenu(lang = loadSettings().lang): Menu {
  const L = LABELS[lang] ?? LABELS.ja;
  const open = getMainMode() === 'panel';
  return Menu.buildFromTemplate([
    { id: 'panel', label: open ? L.close : L.open, click: togglePanel },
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
  tray.on('click', togglePanel);
  tray.on('right-click', () => tray?.popUpContextMenu(buildMenu()));
}
