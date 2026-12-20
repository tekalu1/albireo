// e2e 5: コンテンツの窓（Pleiad のプレビューの写し）。AI を呼ばずに入口（content_open などの中身）を呼び、窓と送るものを確かめる。
//   npm run build && node tests/e2e/flow-content.mjs [exe のパス]   → docs/shots/content-pleiad/ に絵と flow-content.json
// 窓は見えない（hook.cjs で全部 不透明度 0・焦点なし）。押す・引く・打つは CDP（Playwright）で、OS のマウスとキーは使わない。
// 確かめること:
//   1. 画像・Markdown・HTML のタブが Pleiad のプレビューで出る（AI の印つきの画像も）
//   2. 画像に線を書き、コメントを付けると、主の窓の入力欄の上に束が出て、次の頼みに「[コメント N 件]」の文と印を描いた PNG が付く。送ると束が消える
//   3. 窓：ピン無しの窓は 1 枚でタブが増える・束から押すとそのタブが前に出る・ピンを付けると次は別の窓・AI はピンの窓を閉じない・タブの × で閉じる
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Flow, invoke, launch, pageOf, sleep, writeJson, ROOT, cleanDir } from './lib.mjs';

const exe = process.argv[2];
// 窓は OS のマウスも素通しにする（hook-no-mouse.cjs）。ほかの作業が実画面を使っていても触らない
process.env.NODE_OPTIONS = `--require=${join(ROOT, 'tests', 'e2e', 'hook-no-mouse.cjs')}${process.env.NODE_OPTIONS ? ` ${process.env.NODE_OPTIONS}` : ''}`;
const SHOTS = join(ROOT, 'docs', 'shots', 'content-pleiad');
const FIX = join(ROOT, 'tests', 'e2e', 'content-fixtures');
const f = new Flow('content', 'コンテンツの窓：Pleiad のプレビュー・線とコメントを AI へ・窓の動き', SHOTS);
mkdirSync(SHOTS, { recursive: true });

const call = (app, name, ...args) => app.evaluate(async (_e, [n, a]) => globalThis.__albireoContent[n](...a), [name, args]);
/** 見えているプレビューの窓（タブのあるもの。隠した予備の窓は除く） */
async function previewPages(app) {
  const out = [];
  for (const p of app.windows()) {
    if (!p.url().includes('/preview-window.html')) continue;
    if (await p.locator('.pw-tab').count().catch(() => 0)) out.push(p);
  }
  return out;
}
const frameOf = (page, id) => page.frames().find((fr) => fr.url().includes(`path=${id}`));
const ready = async (frame) => { await frame.waitForSelector('.pv-tools', { timeout: 15_000 }); await sleep(800); };

let app;
try {
  const userData = join(ROOT, 'temporary', 'e2e-content-user');
  cleanDir(userData);
  let main;
  await f.step('起動する（AI は呼ばない）', async () => {
    app = await launch({ exe, userData, env: { ALBIREO_E2E_CONTENT: '1' } });
    main = await pageOf(app, 'main');
    for (let i = 0; i < 50 && !(await app.evaluate(() => !!globalThis.__albireoContent)); i++) await sleep(200);
    return main.url();
  });

  const ids = {};
  let pw;
  await f.step('画像（AI の印つき）・Markdown・HTML を開くと、ピン無しの窓 1 枚にタブが 3 つ並ぶ', async () => {
    ids.img = /id: (c\d+)/.exec(await call(app, 'openContent', { kind: 'explain', title: 'sales.png', image: join(FIX, 'sales.png'),
      marks: [{ shape: 'circle', x: 0.6, y: 0.12, w: 0.14, h: 0.2, label: '4 月が最高' }] }))?.[1];
    // 窓が描き終わってから次を開く（Pleiad の open は見えているピン無しの窓にタブを足す。AI が道具を続けて呼ぶ間隔と同じくらい空ける）
    for (let i = 0; i < 40 && !(await call(app, 'windows')).length; i++) await sleep(250);
    ids.md = /id: (c\d+)/.exec(await call(app, 'openContent', { file: join(FIX, 'notes.md') }))?.[1];
    ids.html = /id: (c\d+)/.exec(await call(app, 'openContent', { file: join(FIX, 'lp.html') }))?.[1];
    await sleep(2500);
    const wins = await call(app, 'windows');
    if (wins.length !== 1 || wins[0].tabs.length !== 3) throw new Error(`窓 ${wins.length} 枚・タブ ${wins[0]?.tabs.length}`);
    [pw] = await previewPages(app);
    await pw.setViewportSize({ width: 1000, height: 720 });
    return JSON.stringify(ids);
  });

  await f.step('広い表は右の列まで窓に収まり、窓は入力先を取らずに前へ出る', async () => {
    ids.table = /id: (c\d+)/.exec(await call(app, 'openContent', { kind: 'table', title: 'wide-price-table', table: {
      columns: ['Company', 'Monthly price', 'Annual price', 'Contract', 'Support', 'Free plan', 'Notes'],
      rows: [
        ['Alpha Industries with a long company name', '1,980 yen / month', '19,800 yen / year', '1 month', 'Email and chat support', 'Yes', 'The rightmost column must stay visible'],
        ['Beta Services', '2,980 yen / month', '29,800 yen / year', '12 months', 'Priority support', 'No', 'A long note that wraps instead of pushing the table outward'],
        ['Gamma Cloud', '5,000 yen / month', '50,000 yen / year', '12 months', 'Dedicated manager', 'Trial', 'Right edge'],
      ],
    } }))?.[1];
    await sleep(1800);
    const fr = frameOf(pw, ids.table);
    await ready(fr);
    try {
      for (const width of [880, 520, 360, 1000]) {
        await pw.setViewportSize({ width, height: 720 });
        await fr.waitForFunction(w => {
          const stage = document.querySelector('.pv-stage');
          const table = document.querySelector('.doc-csv .data-table');
          const last = table?.querySelector('th:last-child');
          if (stage?.clientWidth !== w || !last) return false;
          // 最小幅では横移動を許し、どの幅でも単語の途中に改行を入れない。
          if (w === 360) return true;
          return last.getBoundingClientRect().right <= stage.getBoundingClientRect().right
            && table.getBoundingClientRect().left >= stage.getBoundingClientRect().left && table.scrollWidth <= table.clientWidth + 1;
        }, width, { timeout: 3000 });
        const split = await fr.evaluate(() => {
          const range = document.createRange();
          for (const cell of document.querySelectorAll('.doc-csv th, .doc-csv td')) {
            const text = cell.firstChild;
            for (const word of text.textContent.matchAll(/[a-z]+/gi)) {
              range.setStart(text, word.index);
              range.setEnd(text, word.index + word[0].length);
              if (range.getClientRects().length > 1) return word[0];
            }
          }
        });
        if (split) throw new Error(`${width}px で単語が分割された: ${split}`);
        if (width === 880) await f.shot(pw, '05-wide-table');
      }
      const win = await app.browserWindow(pw);
      const id = await win.evaluate(w => w.id);
      if (!await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows().includes(BrowserWindow.fromId(id)), id)) {
        throw new Error('プレビューが Electron の窓の一覧にない');
      }
      const records = () => readFileSync(join(userData, 'logs', 'main.log'), 'utf8').split('\n')
        .filter(line => line.includes('] preview-raise: ')).map(line => JSON.parse(line.split('] preview-raise: ')[1]))
        .filter(r => r.id === id);
      const opened = process.platform === 'win32' ? records().length : 0;
      await call(app, 'drawContent', ids.table, [{ shape: 'circle', selector: 'th:last-child' }]);
      if (await win.evaluate(w => w.isFocused())) throw new Error('プレビューが入力先を奪った');
      if (['win32', 'darwin'].includes(process.platform) && !await win.evaluate(w => w.isAlwaysOnTop())) throw new Error('描画時に最前面にならなかった');
      if (process.platform === 'win32') {
        const raised = records();
        const last = raised.at(-1);
        if (!opened || raised.length !== opened + 1 || !last.ok || !last.topmost || !last.isVisible || last.isMinimized || last.rank < 0) {
          throw new Error('表示・描画時のプレビューの重なり順を確認できない');
        }
      }
    } finally {
      await pw.setViewportSize({ width: 1000, height: 720 });
      await call(app, 'closeContent', ids.table);
    }
  });

  for (const [key, label] of [['html', '30-html'], ['md', '20-markdown'], ['img', '10-image']]) {
    await f.step(`${label} のタブを出して撮る`, async () => {
      await pw.locator('.pw-tab').nth(['img', 'md', 'html'].indexOf(key)).click();
      const fr = frameOf(pw, ids[key]);
      await ready(fr);
      await f.shot(pw, label);
      return fr.url();
    });
  }

  const img = () => frameOf(pw, ids.img);
  await f.step('画像に、えんぴつで線を書く', async () => {
    await img().locator('.pv-tools button').nth(2).click();
    const box = await img().locator('.pv-stage img, img').first().boundingBox();
    const x = box.x + box.width * 0.12, y = box.y + box.height * 0.55;
    await pw.mouse.move(x, y);
    await pw.mouse.down();
    for (let i = 1; i <= 12; i++) await pw.mouse.move(x + i * box.width * 0.04, y + Math.sin(i / 2) * 12);
    await pw.mouse.up();
    await sleep(400);
    return `box ${Math.round(box.width)}x${Math.round(box.height)}`;
  });
  await f.step('画像にコメントを付ける', async () => {
    await img().locator('.pv-tools button').nth(4).click();
    const box = await img().locator('.pv-stage img, img').first().boundingBox();
    await pw.mouse.click(box.x + box.width * 0.88, box.y + box.height * 0.75);
    const input = img().locator('.pv-cnote input').first();
    await input.waitFor({ timeout: 5000 });
    await input.fill('6 月が落ちた理由を書き足して');
    await input.press('Enter');
    await sleep(600);
    await f.shot(pw, '40-image-ink-comment');
  });

  await f.step('主の窓の入力欄の上に、コメントの束（Pleiad の CommentTray）が出る', async () => {
    await main.click('[data-orb]');
    await main.click('[data-count]', { timeout: 5000 });
    await main.waitForSelector('.pv-c-atoms', { timeout: 10_000 });
    await sleep(800);
    await f.shot(main, '50-main-comment-tray');
    return `${await main.locator('.pv-c-atom').count()} 束`;
  });

  await f.step('束を押すと、その画像のタブが窓で前に出る（先に Markdown のタブにしておく）', async () => {
    await pw.locator('.pw-tab').nth(1).click();
    await sleep(500);
    await main.locator('.pv-c-row').first().click();
    await sleep(800);
    const [w] = await call(app, 'windows');
    const active = w.tabs.find((t) => t.id === w.active);
    if (!active?.url.includes(`path=${ids.img}`)) throw new Error(`前に出たタブ: ${active?.url}`);
    return active.title;
  });

  await f.step('次の頼みに付くもの：本文に [コメント 1 件] と、線と印を描いた PNG の添付', async () => {
    const req = await call(app, 'peekSend', 'このグラフを直して');
    writeFileSync(join(SHOTS, '60-sent-text.txt'), `${req.text}\n\n添付: ${(req.attachments ?? []).join(', ')}\n`);
    if (!/\[コメント 1 件\]/.test(req.text) || !req.text.includes('添付の画像 1')) throw new Error(req.text);
    if (req.attachments?.length !== 1 || !/attachments[\\/]c\d+-\d+\.png$/.test(req.attachments[0])) throw new Error(`添付: ${req.attachments}`);
    copyFileSync(req.attachments[0], join(SHOTS, '61-sent-picture.png'));
    return req.text.replace(/\n/g, ' / ');
  });

  await f.step('入力欄から送る（content:send）と、送った分の束と線が消える', async () => {
    await invoke(main, 'content:send', { text: 'このグラフを直して', via: 'text' });
    await main.waitForSelector('.pv-c-atoms', { state: 'detached', timeout: 10_000 });
    await sleep(600);
    const left = await call(app, 'peekSend', 'x');
    if (left.attachments?.length) throw new Error('書き込みが残った');
    await f.shot(pw, '62-after-send');
  });

  await f.step('ピンを付けると、次に開くものは別の窓に出る（窓が 2 枚）', async () => {
    await pw.locator('.pw-tools .pw-btn').first().click();
    await sleep(500);
    await call(app, 'openContent', { kind: 'markdown', title: '別の窓', markdown: '# 2 枚目の窓\n\nピンの窓は残り、新しいものはピン無しの窓に出ます。' });
    await sleep(2500);
    const wins = await call(app, 'windows');
    if (wins.length !== 2 || wins.filter((w) => w.pinned).length !== 1) throw new Error(JSON.stringify(wins.map((w) => [w.pinned, w.tabs.length])));
    const other = (await previewPages(app)).find((p) => p !== pw);
    await other.setViewportSize({ width: 1000, height: 720 });
    await sleep(800);
    await f.shot(other, '70-second-window');
    await f.shot(pw, '71-pinned-window');
    return wins.map((w) => `${w.pinned ? 'ピン' : 'ピン無し'}:${w.tabs.length}`).join('・');
  });

  await f.step('AI が全部閉じても、ピンの窓のタブは残る', async () => {
    const msg = await call(app, 'closeContent');
    await sleep(1200);
    const wins = await call(app, 'windows');
    if (wins.length !== 1 || !wins[0].pinned || wins[0].tabs.length !== 3) throw new Error(`${msg} / ${JSON.stringify(wins.map((w) => [w.pinned, w.tabs.length]))}`);
    return msg;
  });

  await f.step('タブの × で閉じると、そのタブだけ消える', async () => {
    await pw.locator('.pw-tab').nth(2).locator('.pw-x').click();
    await sleep(800);
    const wins = await call(app, 'windows');
    if (wins[0].tabs.length !== 2) throw new Error(`タブ ${wins[0].tabs.length}`);
    await f.shot(pw, '80-tab-closed');
    return `${wins[0].tabs.length} タブ`;
  });
} finally {
  writeJson(join(SHOTS, 'flow-content.json'), f.toJSON());
  await app?.close().catch(() => {});
}
process.exit(f.ok ? 0 : 1);
