// 起動の煙試験（tests/smoke/launch.mjs が ALBIREO_SMOKE_DIR を付けて起動する）。
// 星の窓を撮り、メインの画面に開いて撮り、文字を送って返事が来るのを待って撮り、終わる。人の前面の窓は触らない。
import { app, type BrowserWindow } from 'electron';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setMainMode } from './windows/main-window';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runSmoke(win: BrowserWindow, dir: string): Promise<void> {
  const shot = async (name: string) => writeFileSync(join(dir, `${name}.png`), (await win.webContents.capturePage()).toPNG());
  const log: string[] = [];
  try {
    await new Promise<void>((r) => (win.webContents.isLoading() ? win.webContents.once('did-finish-load', () => r()) : r()));
    await sleep(1500);
    await shot('01-orb');
    setMainMode('panel');
    await sleep(1500);
    await shot('02-panel');
    const typed = await win.webContents.executeJavaScript(`(() => {
      const i = document.querySelector('.panel input'); if (!i) return false;
      i.value = 'こんにちは'; i.form.requestSubmit(); return true; })()`);
    log.push(`typed=${typed}`);
    await sleep(2000);
    const cap = await win.webContents.executeJavaScript(`document.querySelector('.panel .b-caption')?.textContent || ''`);
    log.push(`caption=${cap}`);
    await shot('03-reply');
    const hasCanvas = await win.webContents.executeJavaScript(`!!document.querySelector('.panel canvas')?.getContext`);
    log.push(`canvas=${hasCanvas}`);
    writeFileSync(join(dir, 'smoke.txt'), log.join('\n') + '\n');
  } catch (e) {
    writeFileSync(join(dir, 'smoke.txt'), `error=${(e as Error).stack}\n`);
  } finally {
    app.exit(0);
  }
}
