// e2e 2: 声で頼む。Windows の日本語の声（SAPI）で作った WAV を、Chromium の偽のマイクとして本体に聞かせる。
// 実マイク・実スピーカーには触らない（--use-file-for-fake-audio-capture と --mute-audio）。
//   op run --env-file=<op 参照だけのファイル> -- node tests/e2e/flow-voice.mjs [exe のパス]
// 文字起こしと読み上げのモデルは userData/models か ~/.agent-host/voice-models から探す（無ければ失敗として記録する）。
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { Flow, bootstrap, sleep, writeJson, invoke, ROOT } from './lib.mjs';

const exe = process.argv[2];
const key = process.env.ALBIREO_E2E_KEY;
const f = new Flow('voice', '声で頼む（偽のマイク → 文字起こし → 返事 → 読み上げ）', join(ROOT, 'docs', 'shots', 'G'));
if (!key) { console.error('ALBIREO_E2E_KEY が無い'); process.exit(2); }

const tmp = join(ROOT, 'temporary', 'e2e-voice');
mkdirSync(tmp, { recursive: true });
const raw = join(tmp, 'raw.wav');
const wav = join(tmp, 'request.wav');
const SAY = 'こんにちは。二たす三は、いくつですか。数字だけで答えてください。';

/** 話の後ろに無音を足す（偽のマイクは繰り返し再生するので、次の周回までに間を空ける） */
function pad(src, dst, seconds) {
  const b = readFileSync(src);
  let p = 12, fmt, dataAt = -1, dataLen = 0;
  while (p + 8 <= b.length) {
    const id = b.toString('ascii', p, p + 4), len = b.readUInt32LE(p + 4);
    if (id === 'fmt ') fmt = { rate: b.readUInt32LE(p + 12), ch: b.readUInt16LE(p + 10), bits: b.readUInt16LE(p + 22), byteRate: b.readUInt32LE(p + 16) };
    if (id === 'data') { dataAt = p + 8; dataLen = len; break; }
    p += 8 + len + (len % 2);
  }
  if (!fmt || dataAt < 0) throw new Error('WAV の形が読めない');
  const silence = Buffer.alloc(Math.floor(fmt.byteRate * seconds));
  const lead = Buffer.alloc(Math.floor(fmt.byteRate * 1.5));
  const data = Buffer.concat([lead, b.subarray(dataAt, dataAt + dataLen), silence]);
  const head = Buffer.from(b.subarray(0, dataAt));
  head.writeUInt32LE(head.length - 8 + data.length, 4);
  head.writeUInt32LE(data.length, dataAt - 4);
  writeFileSync(dst, Buffer.concat([head, data]));
  return `${fmt.rate}Hz ${fmt.bits}bit ${fmt.ch}ch ${(data.length / fmt.byteRate).toFixed(1)}s`;
}

let app, main;
try {
  await f.step('SAPI の日本語の声で依頼の WAV を作る', async () => {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(ROOT, 'tests', 'e2e', 'make-voice-wav.ps1'), '-Out', raw, '-Text', SAY], { encoding: 'utf8', timeout: 60_000 });
    if (r.status !== 0) throw new Error(`SAPI が失敗: ${r.stderr?.slice(0, 120)}`);
    return pad(raw, wav, 6);
  });
  await f.step('本体を偽のマイク・消音で起動する', async () => {
    ({ app, main } = await bootstrap({
      exe, userData: join(ROOT, 'temporary', 'e2e-voice-user'), key,
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`, '--mute-audio'],
    }));
    // 流れを集める箱（画面の中に置く）
    await main.evaluate(() => {
      window.__e2e = { transcripts: [], stream: [], speaking: [] };
      window.albireo.on('voice:transcript', (e) => window.__e2e.transcripts.push(e));
      window.albireo.on('agent:stream', (e) => window.__e2e.stream.push(e));
      window.albireo.on('voice:speaking', (e) => window.__e2e.speaking.push(e));
    });
  });
  await f.step('文字起こしと読み上げの準備ができる（voice:status）', async () => {
    const t = Date.now();
    let s;
    await sleep(8000);
    const idle = await invoke(main, 'voice:status');
    if (!idle.sttReady) f.notes.push('オンボーディング直後は自動で文字起こしが開かない（モデルが先にあるとき）。マイクを入れ直す（voice:setMic on）と開く。');
    await invoke(main, 'voice:setMic', { on: true });
    while (Date.now() - t < 120_000) {
      s = await invoke(main, 'voice:status');
      if (s.sttReady && s.ttsReady) break;
      await sleep(1000);
    }
    await f.shot(main, '20-voice-ready');
    if (!(s.sttReady && s.ttsReady)) throw new Error(`準備できない: ${JSON.stringify(s)}`);
    return `${Math.round((Date.now() - t) / 1000)} 秒で準備 / ${JSON.stringify(s)}`;
  });
  await f.step('マイクが ON で、声が確定した文字になる', async () => {
    await invoke(main, 'voice:setMic', { on: true });
    const t = Date.now();
    let fin;
    while (Date.now() - t < 60_000) {
      fin = await main.evaluate(() => window.__e2e.transcripts.find((x) => x.final));
      if (fin) break;
      await sleep(500);
    }
    await f.shot(main, '21-voice-transcript');
    if (!fin) {
      const all = await main.evaluate(() => window.__e2e.transcripts.map((x) => x.text).join(' / '));
      throw new Error(`60 秒で確定の文字が出ない（途中経過: ${all.slice(0, 100) || 'なし'}）`);
    }
    return `文字: ${fin.text}`;
  });
  await f.step('その声が agent に届いて返事が出る（via: voice）', async () => {
    const t = Date.now();
    let end;
    while (Date.now() - t < 90_000) {
      end = await main.evaluate(() => window.__e2e.stream.find((x) => x.type === 'end' || x.type === 'error'));
      if (end) break;
      await sleep(500);
    }
    if (!end) throw new Error('90 秒で返事が出ない');
    if (end.type === 'error') throw new Error(`error: ${end.message}`);
    await f.shot(main, '22-voice-reply');
    const h = await invoke(main, 'agent:history');
    const vu = h.find((m) => m.role === 'user' && m.via === 'voice');
    if (!vu) throw new Error('履歴に voice の発言が無い');
    return `返事: ${end.text.slice(0, 60)}`;
  });
  await f.step('返事が読み上げられる（voice:speaking が出る・実音は消音）', async () => {
    // 長い返事は最初の 1 文を合成するまで数秒かかる。30 秒まで待つ。
    for (let t = 0; t < 30 && !(await main.evaluate(() => window.__e2e.speaking.length)); t++) await sleep(1000);
    const n = await main.evaluate(() => window.__e2e.speaking.length);
    if (!n) throw new Error('voice:speaking が来ない');
    return `${n} 件`;
  });
} catch (e) {
  f.steps.push({ name: '想定外の中断', ok: false, ms: 0, detail: String(e?.message ?? e).slice(0, 300) });
} finally {
  try { await main?.evaluate(() => window.albireo.invoke('voice:setMic', { on: false })); } catch { /* 閉じる */ }
  try { await app?.close(); } catch { /* 呼び元で掃除 */ }
}
writeJson(join(ROOT, 'docs', 'verify', 'results', 'voice.json'), f.toJSON());
console.log(f.ok ? 'PASS voice' : 'FAIL voice');
process.exit(f.ok ? 0 : 1);
