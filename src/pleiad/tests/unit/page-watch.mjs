// Pleiad の tests/unit/isolated-origins.mjs（fa5c77882）のうち、core/page-watch.mjs を確かめる部分（87〜162 行）の写し。
// isolated-origins.mjs のほかの部分（専用の出どころ・html-keys）は Albireo に写していないので、見張りの部分だけを抜き出した。
// 抜き出した本文は書き換えていない。waitFor は Pleiad の tests/lib/holder-harness.mjs の waitFor と同じ。
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createPageWatch } from '../../core/page-watch.mjs';

export const name = 'page-watch';
export const title = '開いているファイルの見張り';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(check, ms = 8000, label = 'condition') {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timeout: ${label}`);
    await wait(10);
  }
}

export default async function (t) {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'pleiad-isolated-origins-'));
  try {
    // 開いているファイル・フォルダーの見張り（page-watch）
    const events = [];
    const watchers = new Map();   // dir -> listener（試験が自ら動かす）
    const watch = createPageWatch({
      watch: (dir, listener) => { watchers.set(dir, listener); return { close() { watchers.delete(dir); } }; },
      emit: (sessionId, file) => events.push({ sessionId, file }), debounceMs: 20 });
    const fileA = path.join(scratch, 'w', 'a.md'), fileB = path.join(scratch, 'w', 'b.md');
    watch.add('s1', fileA, 'file');
    watch.add('s2', fileA, 'file');
    watch.add('s1', fileB, 'file');
    t.ok('同じフォルダーには watch を 1 枚だけ張る', watchers.size === 1);
    const listener = watchers.get([...watchers.keys()][0]);
    listener('change', 'a.md');
    listener('change', 'a.md');   // 連続はまとめる
    await waitFor(() => events.length === 2, 2000);
    t.ok('変わったファイルを見ている会話へだけ知らせる（同じファイルを見ている 2 会話へ 1 回ずつ）',
      JSON.stringify(events.map(e => e.sessionId).sort()) === '["s1","s2"]' && events.every(e => e.file === fileA));
    events.length = 0;
    listener('change', 'b.md'); await wait(60);
    t.ok('ほかのファイルは別の会話へ', events.length === 1 && events[0].sessionId === 's1' && events[0].file === fileB);
    events.length = 0;
    watch.add('s9', path.join(scratch, 'w'), 'dir');
    listener('rename', 'anything.txt');
    await waitFor(() => events.length === 1, 2000);
    t.ok('フォルダーの見張りは直下の子のどれかが変われば知らせる', events[0].sessionId === 's9');
    events.length = 0;
    watch.removeSession('s1');
    listener('change', 'a.md'); listener('change', 'b.md'); await wait(60);
    t.ok('会話ぶんを消すと、その会話へはもう知らせない', events.every(e => e.sessionId !== 's1'));
    events.length = 0;
    // 持ち主（画面×タブ）ごとの数え方: 1 つの持ち主が外しても、同じ会話の別のタブ・別の会話の分は残る（指摘 3）
    watch.add('s3', fileA, 'file', 'screen:a/page:1');
    watch.add('s3', fileA, 'file', 'screen:a/page:2');
    watch.add('s4', fileA, 'file', 'screen:b/page:1');
    watch.remove('s3', fileA, 'file', 'screen:a/page:1');
    listener('change', 'a.md'); await waitFor(() => events.length === 4, 2000);
    t.ok('1 つの持ち主が外しても、同じ会話の別のタブと別の会話の分は残る（s2・フォルダーの s9 も）',
      JSON.stringify(events.map(e => e.sessionId).sort()) === '["s2","s3","s4","s9"]');
    events.length = 0;
    watch.removeClient('screen:a');
    listener('change', 'a.md'); await wait(60);
    t.ok('画面の持ち主ぶんを消すとその画面ぶんだけ外れる（s3 の両タブが外れ、s2・s4・s9 は残る）',
      JSON.stringify(events.map(e => e.sessionId).sort()) === '["s2","s4","s9"]');
    events.length = 0;
    watch.removeSession('s3'); watch.removeSession('s4');
    watch.close();
    t.ok('close は全部の watch を畳む', watchers.size === 0 && watch.stats().targets === 0);

    // fs.watch の error: 受け手が無いと uncaughtException でサーバーが落ちる。見張りだけを外し、次は張り直す
    const errorEvents = [];
    const errorWatchers = [];
    const errorWatch = createPageWatch({
      watch: (dir, listener) => {
        const watcher = new EventEmitter();
        watcher.listener = listener;
        watcher.closed = false;
        watcher.close = () => { watcher.closed = true; };
        errorWatchers.push(watcher);
        return watcher;
      },
      emit: (sessionId, file) => errorEvents.push({ sessionId, file }), debounceMs: 20 });
    const goneFile = path.join(scratch, 'gone', 'a.md');
    errorWatch.add('s8', goneFile, 'file');
    const firstWatcher = errorWatchers[0];
    let threw = false;
    try { firstWatcher.emit('error', new Error('watch failed')); } catch { threw = true; }
    t.ok('watch の error は外へ出さず、そのフォルダーの見張りだけを外す',
      !threw && firstWatcher.listenerCount('error') === 1 && firstWatcher.closed
      && errorWatch.stats().dirs === 0 && errorWatch.stats().targets === 0);
    errorWatch.add('s8', goneFile, 'file');
    t.ok('同じフォルダーが要るときは watch を張り直せる',
      errorWatchers.length === 2 && errorWatch.stats().dirs === 1 && errorWatch.stats().targets === 1);
    errorWatchers[1].listener('change', 'a.md');
    await waitFor(() => errorEvents.length === 1, 2000);
    t.ok('張り直した watch は変化を知らせる', errorEvents[0]?.sessionId === 's8' && errorEvents[0]?.file === goneFile);
    errorWatch.close();
  } finally {
    await fs.rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
}
