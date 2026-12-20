// 設定・オンボーディングの窓。持ち主：単位 F。
import { app, BrowserWindow } from 'electron';
import { loadPageWithRetry, secureWebPreferences } from '../windows/pages';
import { SHEET, sheetRect } from './sheet-geom';
import { getMainWindow, getMainWorkArea, getOpenDir, getPanelBounds, onPlaceChange, setSheetProbe, TOP_LEVEL } from '../windows/main-window';

type Page = 'settings' | 'onboarding';
const open = new Map<string, BrowserWindow>();

const SIZE: Record<Page, { width: number; height: number; minWidth: number; minHeight: number }> = {
  settings: { width: 560, height: 720, minWidth: 420, minHeight: 520 },
  onboarding: { width: 960, height: 640, minWidth: 720, minHeight: 560 },
};

export function sheetBounds(height?: number) {
  const panel = getPanelBounds();
  const main = getMainWindow();
  const bounds = main && !main.isDestroyed() ? main.getBounds() : panel;
  return sheetRect(getMainWorkArea(), panel, bounds, getOpenDir(), height);
}

// 窓の高さを板の中身に合わせる（中身の短い画面で窓の下半分が空かないように）。
// 設定の窓は付け根の辺（上へ開くなら下端、下へ開くなら上端）をパネルにそろえたまま、反対の辺だけ動かす。画面写しの窓（枠つき）は今の下端を保ち、高さの差だけ動かす。
// height は中身に要る高さ、inner は今の innerHeight（どちらも CSS px。枠・メニューの分は差で消える）。
export function fitSheet(win: BrowserWindow | null, height: number, inner: number): void {
  if (!win || win.isDestroyed() || !Number.isFinite(height) || !Number.isFinite(inner)) return;
  const now = win.getBounds();
  if (win === pageWindow('settings')) {
    const b = sheetBounds(height);
    if (now.width === b.width && now.height === b.height && now.x === b.x && now.y === b.y) return;
    win.setBounds(b);
    return;
  }
  const d = Math.round(Math.min(SHEET.maxH, Math.max(SHEET.minH, height)) - inner);
  if (d) win.setBounds({ y: now.y - d, height: now.height + d });
}

/** A の win:open からも呼ばれる（返り値は void のまま） */
export function openPageWindow(page: Page, query: Record<string, string> = {}): void {
  ensurePageWindow(page, query);
}

// Mac は Dock を隠して常駐する。オンボーディングは通常の窓なので、開いている間だけ Dock に出す。
function setDock(show: boolean) {
  if (process.platform !== 'darwin') return;
  if (show) void app.dock?.show();
  else app.dock?.hide();
}

export function ensurePageWindow(page: Page, query: Record<string, string> = {}): BrowserWindow {
  const had = open.get(page);
  if (had && !had.isDestroyed()) { had.show(); had.focus(); return had; }
  if (page === 'onboarding') setDock(true);
  if (page === 'settings') followMain();
  const win = new BrowserWindow(page === 'settings' ? {
    ...sheetBounds(),
    show: false,
    title: 'Albireo',
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    webPreferences: secureWebPreferences(),
  } : {
    ...SIZE[page],
    // 中身を 960×640 にする（題の帯の分を引かない。エージェントの 7 つと［つなぐ］までをスクロールせずに見せる）
    useContentSize: true,
    show: false,
    title: 'Albireo',
    backgroundColor: '#0b0c0f',
    autoHideMenuBar: true,
    webPreferences: secureWebPreferences(),
  });
  // Windows の 'floating' は Electron がタスクバーの後ろに置く段で、ほかのアプリの後ろに回る。パネルと同じ段にする
  if (page === 'settings') win.setAlwaysOnTop(true, process.platform === 'darwin' ? 'floating' : TOP_LEVEL);
  // 煙試験・画面写しのときは人の前面を奪わない
  // 煙試験（ALBIREO_SMOKE_DIR）は画面に出さない（A の smoke が隠したまま撮って窓の外周の画素を数える）
  if (process.env.ALBIREO_SMOKE_DIR) win.webContents.setBackgroundThrottling(false);
  else win.once('ready-to-show', () => (process.env.ALBIREO_SHOT_DIR ? win.showInactive() : win.show()));
  // 読めなかった窓は閉じて一覧から外す（隠れたまま残ると、次に開こうとしても同じ窓が再利用される）
  void loadPageWithRetry(win, page, query).catch((error) => {
    console.error(`[settings] could not load the ${page} window`, error);
    if (!win.isDestroyed()) win.destroy();
  });
  win.on('closed', () => {
    open.delete(page);
    if (page === 'onboarding') setDock(false);
  });
  open.set(page, win);
  return win;
}

/** 星・開いた画面を動かしたら、設定の板も付いて行く。ほかのアプリを押したときに板が開いているかを A に渡す（1 回だけつなぐ） */
let following = false;
function followMain(): void {
  if (following) return;
  following = true;
  setSheetProbe(() => pageWindow('settings'));
  onPlaceChange(() => {
    const w = pageWindow('settings');
    if (w) w.setBounds(sheetBounds(w.getBounds().height));
  });
}

export function closePageWindow(page: Page): void {
  const w = open.get(page);
  if (w && !w.isDestroyed()) w.close();
}

export const pageWindow = (page: Page): BrowserWindow | undefined => {
  const w = open.get(page);
  return w && !w.isDestroyed() ? w : undefined;
};
