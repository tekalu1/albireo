// 更新の画面写し（ALBIREO_UPDATE_SHOTS=dir を付けて起動）。メインの窓を画面に出さない形（main-window.ts の SMOKE）で開き、
// パネルの見出しの知らせを状態ごとに撮って終わる。人の前面の窓・OS の入力は触らない（tests/shots/update-shots.mjs から呼ぶ）。
// 状態は本物と同じ update:state を流して作る（画面のコードは本番と同じ道を通る）。
import { app, BrowserWindow } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { UpdateState } from '@shared/update';
import { broadcast } from '../ipc/handle';
import { setAppState } from '../app-ipc';
import { getMainWindow, setMainMode } from '../windows/main-window';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 隠した窓は撮るときにだけ描き直すので、最初の 1 枚は前の絵のことがある。1 枚捨ててから撮る */
async function capture(w: BrowserWindow): Promise<Electron.NativeImage> {
  await w.webContents.capturePage();
  await sleep(150);
  return w.webContents.capturePage();
}

const base = (patch: Partial<UpdateState>): UpdateState => ({
  phase: 'none', current: '0.4.2', version: null, percent: null, error: null,
  enabled: true, mode: 'auto', waiting: false, restarting: false, updated: null, ...patch,
});
const NEW = { phase: 'ready' as const, version: '0.5.0', percent: 100 };

export async function runUpdateShots(dir: string): Promise<void> {
  const win = getMainWindow();
  if (!win) return;
  mkdirSync(dir, { recursive: true });
  const js = <T = unknown>(code: string) => win.webContents.executeJavaScript(code) as Promise<T>;
  const M = 'window.__albireoMain';
  const log: string[] = [];
  const errors: string[] = [];
  win.webContents.on('console-message', (e) => { if (e.level === 'error' && !e.message.includes('fonts.googleapis.com')) errors.push(e.message); });
  const shot = async (name: string) => {
    const img = await capture(win);
    writeFileSync(join(dir, `${name}.png`), img.toPNG());
    log.push(`${name}: ${img.getSize().width}x${img.getSize().height}`);
  };
  const idle = async () => { setAppState({ state: 'on', where: null }); await sleep(500); };
  try {
    await new Promise<void>((r) => (win.webContents.isLoading() ? win.webContents.once('did-finish-load', () => r()) : r()));
    await sleep(1500);
    setMainMode('panel');
    await sleep(1500);
    const center = (sel: string) => js<{ x: number; y: number }>(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    const move = (x: number, y: number) => win.webContents.sendInputEvent({ type: 'mouseMove', x, y });

    for (const theme of ['dark', 'light'] as const) {
      // 前の回の字幕（更新後の一言）を消してから撮る
      await js(`${M}.stopAll()`);
      await js(`${M}.theme('${theme}'); document.body.style.background = 'radial-gradient(90% 80% at 70% 20%, var(--c-desk-1), var(--c-desk-2))'`);
      // 最新・ダウンロード中：見出しには何も出さない（モックの決まり）
      await idle();
      broadcast('update:state', base({}));
      await sleep(700);
      await shot(`${theme}-panel-current`);
      broadcast('update:state', base({ phase: 'downloading', version: '0.5.0', percent: 42 }));
      await sleep(700);
      await shot(`${theme}-panel-downloading`);
      // 準備できた
      broadcast('update:state', base(NEW));
      await sleep(800);
      await shot(`${theme}-panel-ready`);
      // 作業の終わりを待つ（AI が操作中）
      setAppState({ state: 'operating', where: 'browser' });
      broadcast('update:state', base({ ...NEW, waiting: true }));
      await sleep(900);
      await shot(`${theme}-panel-waiting`);
      // 再起動中（キャラを休ませる）
      await idle();
      broadcast('update:state', base({ ...NEW, restarting: true }));
      await sleep(900);
      await shot(`${theme}-panel-restarting`);
      // 失敗
      broadcast('update:state', base({ phase: 'error', error: 'update.error.download' }));
      await sleep(800);
      await shot(`${theme}-panel-error`);
      // ダウンロードのページ（署名のない Mac）
      broadcast('update:state', base({ phase: 'available', mode: 'page', version: '0.5.0' }));
      await sleep(800);
      await shot(`${theme}-panel-page`);
      // 更新のあと（字幕を 1 回だけ）
      await idle();
      broadcast('update:state', base({ updated: '0.5.0' }));
      await sleep(1000);
      await shot(`${theme}-panel-after`);
      // 次の状態へ戻す（字幕は消す）
      broadcast('update:state', base({}));
      await sleep(400);
    }

    // ホバー・フォーカス（ダーク）
    await js(`${M}.stopAll(); ${M}.theme('dark')`);
    await idle();
    broadcast('update:state', base(NEW));
    await sleep(800);
    let c = await center('.up-chip');
    move(c.x, c.y); await sleep(600);
    await shot('ix-chip-hover');
    c = await center('.up-chip');
    win.webContents.sendInputEvent({ type: 'mouseDown', x: c.x, y: c.y, button: 'left', clickCount: 1 });
    await sleep(300);
    await shot('ix-chip-press');
    win.webContents.sendInputEvent({ type: 'mouseUp', x: c.x, y: c.y, button: 'left', clickCount: 1 });
    move(2, 2); await sleep(400);
    await js(`document.activeElement?.blur(); document.querySelector('.up-chip').focus({ focusVisible: true })`);
    await sleep(400);
    await shot('ix-chip-focus');
    // 待つ（× ボタン）のホバー
    broadcast('update:state', base({ ...NEW, waiting: true }));
    await sleep(800);
    c = await center('.up-wait .ui-btn');
    move(c.x, c.y); await sleep(500);
    await shot('ix-wait-close-hover');
    move(2, 2);
    broadcast('update:state', base({}));
    await sleep(300);

    // 星の形のときに update:state が届き、あとでパネルを開いた場合（閉じている間は幅を測れないので開いたときに作る）
    await js(`${M}.stopAll()`);
    setMainMode('orb');
    await sleep(1000);
    broadcast('update:state', base(NEW));
    await sleep(400);
    setMainMode('panel');
    await sleep(1500);
    await shot('dark-panel-ready-from-orb');
    broadcast('update:state', base({}));
    await sleep(300);
    log.push(`errors=${JSON.stringify(errors)}`);
  } catch (e) {
    log.push(`error=${(e as Error).stack}`);
  }
  writeFileSync(join(dir, 'shots.txt'), log.join('\n') + '\n');
  // registerUpdate の呼び出し元が app.quit() する
  void app;
}
