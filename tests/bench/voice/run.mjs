#!/usr/bin/env node
// 音声認識の計測ハーネス（issue #13 案 1）。固定の試験セットで、モデル・設定ごとに
//   - 日本語 CER（strict / 許容）、英語 WER、文の完全一致率
//   - 1 回の読みの時間（p50 / p90）と RTFx
//   - --stream: アプリの stt.mjs を実時間で動かしたときの「話し終わり→確定」までの時間と途中表示の回数
// を測って比べる。使い方は tests/bench/voice/README.md。
//
//   node tests/bench/voice/run.mjs --set temporary/stt-bench/sample-ja-en --engine cohere-2.0-q4k-gpu --engine nano-int4-onnx
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readWav16kMono } from './wav.mjs';
import { scoreUtterance, summarize, pct } from './metrics.mjs';
import { createSpeechCpp } from './engines/speechcpp.mjs';
import { createSherpa } from './engines/sherpa.mjs';
import { createCorrected } from './engines/corrected.mjs';
import { runStream } from './stream.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const DEFAULT_ENGINES = join(HERE, 'engines.json');
const DEFAULT_OUT = join(ROOT, 'temporary', 'stt-bench', 'reports');
const DEFAULT_REPS = 3;
const P90 = 0.9;

function parseArgs(argv) {
  const args = { engines: [], set: undefined, config: DEFAULT_ENGINES, speech: undefined, reps: DEFAULT_REPS, stream: false, lang: undefined, out: undefined, list: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => { const v = argv[++i]; if (v == null) throw new Error(`${a} に値が無い`); return v; };
    if (a === '--set') args.set = next();
    else if (a === '--engine') args.engines.push(next());
    else if (a === '--engines') args.config = next();
    else if (a === '--speech') args.speech = next();
    else if (a === '--reps') args.reps = Number(next());
    else if (a === '--lang') args.lang = next();
    else if (a === '--out') args.out = next();
    else if (a === '--stream') args.stream = true;
    else if (a === '--list') args.list = true;
    else if (a === '-h' || a === '--help') args.help = true;
    else throw new Error(`知らない引数: ${a}`);
  }
  if (!Number.isInteger(args.reps) || args.reps < 1) throw new Error('--reps は 1 以上の整数');
  if (args.lang && !['ja', 'en'].includes(args.lang)) throw new Error('--lang は ja か en');
  return args;
}

const HELP = `使い方: node tests/bench/voice/run.mjs --set <フォルダー> --engine <名前>... [オプション]
  --set <dir>        manifest.jsonl と wav のあるフォルダー（必須）
  --engine <name>    engines.json のエンジン名（繰り返し可）
  --engines <file>   エンジンの定義ファイル（既定: tests/bench/voice/engines.json）
  --speech <path>    speech.cpp の実行ファイル（既定: 環境変数 ALBIREO_BENCH_SPEECH か PATH の speech）
  --reps <n>         1 ケースの読みの回数（既定 3。1 回目はウォームアップで数えない）
  --stream           アプリの stt.mjs を通した実時間の計測もする（ケース数 × 音の長さぶん時間が掛かる）
  --lang ja|en       その言語のケースだけ
  --out <dir>        レポートの出力先（既定: temporary/stt-bench/reports/<日時>）
  --list             engines.json のエンジン一覧を出す`;

function expand(value, key) {
  if (typeof value !== 'string') return value;
  return value.replace(/\$\{([A-Z0-9_]+)(?::-([^}]*))?\}/g, (_, name, fallback) => {
    const v = process.env[name] || fallback;
    if (!v) throw new Error(`環境変数 ${name} が無い（engines.json の ${key} を展開するのに要る）`);
    return v;
  });
}

function loadEngines(file) {
  if (!existsSync(file)) throw new Error(`エンジンの定義ファイルが無い: ${file}`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

function createEngine(name, config, speech, engines) {
  if (config.type === 'speechcpp') {
    return createSpeechCpp({
      name, model: config.model, device: config.device ?? 'auto', threads: config.threads,
      options: config.options ?? {}, binary: speech ?? expand(config.binary, 'binary') ?? process.env.ALBIREO_BENCH_SPEECH ?? 'speech',
    });
  }
  if (config.type === 'sherpa') {
    return createSherpa({
      name, kind: config.kind, dir: expand(config.dir, 'dir'), numThreads: config.numThreads ?? 4,
      featureDim: config.featureDim ?? 80, encoder: config.encoder, decoder: config.decoder, joiner: config.joiner, padMs: config.padMs ?? 0,
    });
  }
  if (config.type === 'corrected') {
    const sttConfig = engines?.[config.stt];
    if (!sttConfig) throw new Error(`${name}: stt のエンジン「${config.stt}」が engines に無い`);
    const stt = createEngine(config.stt, sttConfig, speech, engines);
    const llm = {
      ...config.llm,
      baseUrl: expand(config.llm?.baseUrl, 'llm.baseUrl'),
      model: expand(config.llm?.model, 'llm.model'),
    };
    return createCorrected({ name, stt, llm, context: config.context ?? {}, hints: config.hints ?? [], guard: config.guard });
  }
  throw new Error(`知らない type: ${config.type}（speechcpp か sherpa か corrected）`);
}

function loadSet(dir, lang) {
  const manifest = join(dir, 'manifest.jsonl');
  if (!existsSync(manifest)) throw new Error(`manifest.jsonl が無い: ${manifest}（make-samples.mjs で作るか、録音したセットを置く）`);
  const cases = [];
  const seen = new Set();
  for (const [i, line] of readFileSync(manifest, 'utf8').split('\n').entries()) {
    if (!line.trim()) continue;
    let item;
    try { item = JSON.parse(line); } catch { throw new Error(`manifest.jsonl の ${i + 1} 行目が JSON でない`); }
    for (const key of ['id', 'lang', 'text', 'file']) if (typeof item[key] !== 'string' || !item[key]) throw new Error(`manifest.jsonl の ${i + 1} 行目に ${key} が無い`);
    if (!['ja', 'en'].includes(item.lang)) throw new Error(`manifest.jsonl の ${i + 1} 行目: lang は ja か en（${item.lang}）`);
    if (seen.has(item.id)) throw new Error(`manifest.jsonl: id が重なっている（${item.id}）`);
    seen.add(item.id);
    if (lang && item.lang !== lang) continue;
    const { pcm, ms } = readWav16kMono(join(dir, item.file));
    cases.push({ id: item.id, lang: item.lang, text: item.text, condition: item.condition ?? '', pcm, audioMs: ms });
  }
  if (!cases.length) throw new Error(`試験ケースが 0 件（${manifest}）`);
  return cases;
}

function median(sorted) { return sorted[Math.floor(sorted.length / 2)]; }
function percentile(sorted, p) { return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]; }

async function runEngine(name, config, cases, args, engines) {
  const scoped = config.languages ? cases.filter(c => config.languages.includes(c.lang)) : cases;
  if (!scoped.length) throw new Error(`${name}: 対象の言語のケースが無い（${config.languages.join('/')}）`);
  const engine = createEngine(name, config, args.speech, engines);
  const rows = [];
  try {
    for (const c of scoped) {
      await engine.transcribe(c.pcm, { language: c.lang });   // ウォームアップ（計測しない）
      const times = [];
      let hyp = '', last = null;
      for (let r = 0; r < args.reps; r++) {
        last = await engine.transcribe(c.pcm, { language: c.lang });
        times.push(last.ms);
        hyp = last.text;
      }
      times.sort((a, b) => a - b);
      const p50 = median(times);
      const score = scoreUtterance(c.text, hyp, c.lang);
      const row = {
        id: c.id, lang: c.lang, condition: c.condition, ref: c.text, hyp,
        audioMs: Math.round(c.audioMs), p50Ms: Math.round(p50), p90Ms: Math.round(percentile(times, P90)),
        rtfx: Number((c.audioMs / p50).toFixed(1)), ...score,
      };
      if (last?.correction) {
        const rawScore = scoreUtterance(c.text, last.raw, c.lang);
        Object.assign(row, {
          raw: last.raw, rawMs: Math.round(last.rawMs ?? 0), llmMs: Math.round(last.llmMs ?? 0),
          rawEditsStrict: rawScore.editsStrict, rawEditsLoose: rawScore.editsLoose,
          correction: { changed: last.correction.changed, accepted: last.correction.accepted, reason: last.correction.reason, edits: last.correction.edits ?? null, usage: last.correction.usage ?? null },
        });
      }
      rows.push(row);
    }
    if (args.stream) {
      for (const [i, row] of rows.entries()) {
        const c = scoped[i];
        const s = await runStream({ engine, pcm: c.pcm, language: c.lang, speculate: config.speculate });
        const streamScore = scoreUtterance(c.text, s.text, c.lang);
        row.stream = { ...s, hyp: s.text, cerStrict: streamScore.cerStrict, cerLoose: streamScore.cerLoose, exactLoose: streamScore.exactLoose };
      }
    }
  } finally {
    await engine.close();
  }
  return rows;
}

function summarizeEngine(rows, stream) {
  const summary = summarize(rows);
  const p50s = rows.map(r => r.p50Ms).sort((a, b) => a - b);
  const rtfx = rows.map(r => r.rtfx).sort((a, b) => a - b);
  const out = { summary, latency: { p50Ms: median(p50s), p90Ms: percentile(p50s, P90), medianRtfx: median(rtfx) } };
  const corr = rows.filter(r => r.raw !== undefined);
  if (corr.length) {
    const sum = (list, key) => list.reduce((n, r) => n + r[key], 0);
    const cerRows = corr.some(r => r.lang === 'ja') ? corr.filter(r => r.lang === 'ja') : corr;   // summarize と同じく CER は日本語の行だけで
    const rawCerStrict = sum(cerRows, 'rawEditsStrict') / Math.max(1, sum(cerRows, 'refChars'));
    const rawCerLoose = sum(cerRows, 'rawEditsLoose') / Math.max(1, sum(cerRows, 'refLooseChars'));
    const llm = corr.map(r => r.llmMs).sort((a, b) => a - b);
    const rawMs = corr.map(r => r.rawMs).sort((a, b) => a - b);
    const failed = (reason) => ['aborted', 'timeout', 'error'].includes(reason);
    out.correction = {
      rawCerStrict, rawCerLoose,
      deltaStrict: rawCerStrict - summary.cerStrict,
      deltaLoose: rawCerLoose - summary.cerLoose,
      changed: corr.filter(r => r.correction.changed).length,
      rejected: corr.filter(r => !r.correction.accepted && !failed(r.correction.reason)).length,
      failed: corr.filter(r => failed(r.correction.reason)).length,
      llmMsP50: median(llm), llmMsP90: percentile(llm, P90),
      rawMsP50: median(rawMs),
    };
  }
  if (stream) {
    const done = rows.filter(r => r.stream?.speechEndToFinalMs != null).map(r => r.stream.speechEndToFinalMs).sort((a, b) => a - b);
    const partials = rows.filter(r => r.stream).map(r => r.stream.partialCount).sort((a, b) => a - b);
    const timedOut = rows.filter(r => r.stream && r.stream.error).length;
    const streamRows = rows.filter(r => r.stream).map(r => ({
      ...r, ...scoreUtterance(r.ref, r.stream.hyp, r.lang), hyp: r.stream.hyp, p50Ms: r.stream.tookMs, condition: r.condition,
    }));
    out.stream = {
      speechEndToFinalMsP50: done.length ? median(done) : null,
      speechEndToFinalMsP90: done.length ? percentile(done, P90) : null,
      partialCountMedian: partials.length ? median(partials) : null,
      timeouts: timedOut,
      summary: summarize(streamRows),
    };
    const sc = rows.filter(r => r.stream?.correction);
    if (sc.length) {
      const ready = sc.map(r => r.stream.correction.finalToReadyMs).sort((a, b) => a - b);
      const end = sc.map(r => r.stream.correction.speechEndToReadyMs).filter(v => v != null).sort((a, b) => a - b);
      const tot = (sub) => rows.reduce((n, r) => n + (r.stream?.speculation?.[sub] ?? 0), 0);
      out.stream.correction = {
        finalToReadyMsP50: median(ready), finalToReadyMsP90: percentile(ready, P90),
        speechEndToReadyMsP50: end.length ? median(end) : null, speechEndToReadyMsP90: end.length ? percentile(end, P90) : null,
        changed: sc.filter(r => r.stream.correction.changed).length,
        fired: tot('fired'), wasted: tot('wasted'), reused: tot('reused'), direct: tot('direct'),
      };
    }
  }
  return out;
}

function printAligned(lines) {
  const widths = lines[0].map((_, i) => Math.max(...lines.map(l => [...(l[i] ?? '')].length)));
  for (const l of lines) console.log(l.map((c, i) => String(c ?? '') + ' '.repeat(Math.max(0, widths[i] - [...String(c ?? '')].length))).join('  '));
}

function printTable(results, stream) {
  const head = ['エンジン', 'CER strict', 'CER 許容', 'WER(en)', '完全一致', 'p50(ms)', 'RTFx', stream ? '確定まで(ms)' : null].filter(Boolean);
  const lines = [head];
  for (const [name, r] of Object.entries(results)) {
    lines.push([
      name, pct(r.summary.cerStrict), pct(r.summary.cerLoose), pct(r.summary.werEn), pct(r.summary.exactLoose, 0),
      String(r.latency.p50Ms), String(r.latency.medianRtfx), stream ? String(r.stream.speechEndToFinalMsP50 ?? '—') : null,
    ].filter(v => v != null));
  }
  printAligned(lines);
  const corrected = Object.entries(results).filter(([, r]) => r.correction);
  if (!corrected.length) return;
  console.log('\n補正の内訳（生の文 → 補正後）');
  const rows = [['エンジン', '補正前 CER strict', '補正後 CER strict', '改善', '変更', '却下', '失敗', 'LLM p50(ms)',
    ...(stream ? ['確定→送信 p50(ms)', '話し終わり→送信 p50(ms)', '先読み 発火/無駄/再利用'] : [])]];
  for (const [name, r] of corrected) {
    const c = r.correction, sc = r.stream?.correction;
    const gain = (c.rawCerStrict - r.summary.cerStrict) * 100;
    rows.push([name, pct(c.rawCerStrict), pct(r.summary.cerStrict), (gain >= 0 ? '+' : '') + gain.toFixed(2) + 'pt', String(c.changed), String(c.rejected), String(c.failed), String(c.llmMsP50),
      ...(stream ? [sc ? String(sc.finalToReadyMsP50) : '—', sc?.speechEndToReadyMsP50 != null ? String(sc.speechEndToReadyMsP50) : '—', sc ? `${sc.fired}/${sc.wasted}/${sc.reused}` : '—'] : [])]);
  }
  printAligned(rows);
}

function markdown(results, cases, stream) {
  const out = [];
  out.push('# 音声認識の計測結果', '');
  out.push(`- ケース数: ${cases.length}（ja ${cases.filter(c => c.lang === 'ja').length} / en ${cases.filter(c => c.lang === 'en').length}）`);
  out.push('- CER は正解の文字数で重み付け（strict: 空白・句読点・記号を除く / 許容: カタカナ→ひらがな・長音の除去も）。WER は英語の語単位。完全一致は許容の正規化で文がそのまま一致した割合。');
  if (stream) out.push('- 「確定まで」はアプリの stt.mjs を実時間で通したときの、最後の声から確定イベントまでの時間（無音待ち 600ms を含む）の中央値。');
  out.push('');
  const cols = ['エンジン', 'CER strict', 'CER 許容', 'WER(en)', '完全一致', 'p50(ms)', 'RTFx'];
  if (stream) cols.push('確定まで p50(ms)', '途中表示 回数', 'タイムアウト');
  out.push('| ' + cols.join(' | ') + ' |');
  out.push('|' + cols.map(() => '---').join('|') + '|');
  for (const [name, r] of Object.entries(results)) {
    const cells = [name, pct(r.summary.cerStrict), pct(r.summary.cerLoose), pct(r.summary.werEn), pct(r.summary.exactLoose, 0), r.latency.p50Ms, r.latency.medianRtfx];
    if (stream) cells.push(r.stream.speechEndToFinalMsP50 ?? '—', r.stream.partialCountMedian ?? '—', r.stream.timeouts);
    out.push('| ' + cells.join(' | ') + ' |');
  }
  out.push('');
  const corrected = Object.entries(results).filter(([, r]) => r.correction);
  if (corrected.length) {
    out.push('## LLM 後補正の内訳', '');
    out.push('| エンジン | 補正前 CER strict | 補正後 CER strict | 改善 | 変更 | 却下 | 失敗 | LLM p50(ms) |' + (stream ? ' 確定→送信 p50(ms) | 話し終わり→送信 p50(ms) | 先読み 発火/無駄/再利用 |' : ''));
    out.push('|' + Array.from({ length: stream ? 12 : 8 }, () => '---').join('|') + '|');
    for (const [name, r] of corrected) {
      const c = r.correction, sc = r.stream?.correction;
      const gain = (c.rawCerStrict - r.summary.cerStrict) * 100;
      const cells = [name, pct(c.rawCerStrict), pct(r.summary.cerStrict), (gain >= 0 ? '+' : '') + gain.toFixed(2) + 'pt', c.changed, c.rejected, c.failed, c.llmMsP50];
      if (stream) cells.push(sc ? sc.finalToReadyMsP50 : '—', sc?.speechEndToReadyMsP50 ?? '—', sc ? `${sc.fired}/${sc.wasted}/${sc.reused}` : '—');
      out.push('| ' + cells.join(' | ') + ' |');
    }
    out.push('');
    out.push('- 変更: 採用して文が変わった件数 / 却下: 歯止め（大きく違う・長さ）で生の文に戻した件数 / 失敗: 時間切れ・中止・通信エラー。');
    out.push('- 確定→送信: 確定イベントから補正済みテキストが用意できるまで / 話し終わり→送信: 最後の声のフレームから補正済みテキストが用意できるまで（無音待ち 600ms を含む）。');
    out.push('- 先読み: 発火した回数 / 声が戻って中止した（無駄になった）回数 / 確定時にそのまま使えた回数。');
    out.push('');
  }
  for (const [name, r] of Object.entries(results)) {
    const corr = r.rows.some(row => row.raw !== undefined);
    out.push(`## ${name}`, '');
    const head = ['id', '条件', '正解', '認識結果', ...(corr ? ['生の文', '補正'] : []), 'CER strict', 'p50(ms)'];
    if (stream) head.push('確定まで(ms)', ...(corr ? ['確定→送信(ms)', '先読み 発火/無駄/再利用'] : []));
    out.push('| ' + head.join(' | ') + ' |');
    out.push('|' + head.map(() => '---').join('|') + '|');
    for (const row of r.rows) {
      const s = stream && row.stream ? String(row.stream.speechEndToFinalMs ?? row.stream.error ?? '—') : null;
      const cells = [row.id, row.condition, row.ref, row.hyp.replace(/\|/g, '\\|'),
        ...(corr ? [String(row.raw ?? '').replace(/\|/g, '\\|'), row.correction ? `${row.correction.changed ? '変更' : row.correction.accepted ? '同じ' : '却下:' + row.correction.reason}` : ''] : []),
        pct(row.cerStrict), row.p50Ms];
      if (stream) {
        cells.push(s);
        if (corr) cells.push(row.stream?.correction ? String(row.stream.correction.finalToReadyMs) : '—', row.stream?.speculation ? `${row.stream.speculation.fired}/${row.stream.speculation.wasted}/${row.stream.speculation.reused}` : '—');
      }
      out.push('| ' + cells.join(' | ') + ' |');
    }
    out.push('');
  }
  return out.join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(HELP); return; }
  const engines = loadEngines(args.config);
  if (args.list || !args.engines.length) {
    for (const [name, c] of Object.entries(engines)) console.log(`${name.padEnd(28)} ${JSON.stringify(c)}`);
    if (!args.list) console.log('\n' + HELP);
    return;
  }
  for (const name of args.engines) if (!engines[name]) throw new Error(`知らないエンジン: ${name}（--list で一覧）`);
  if (!args.set) throw new Error('--set <フォルダー> が要る（manifest.jsonl と wav のあるフォルダー）');
  const cases = loadSet(args.set, args.lang);
  const startedAt = new Date().toISOString();
  const results = {};
  for (const name of args.engines) {
    console.error(`[${name}] ${cases.length} ケース × ${args.reps} 回${args.stream ? ' + stream' : ''}...`);
    const rows = await runEngine(name, engines[name], cases, args, engines);
    results[name] = { config: engines[name], ...summarizeEngine(rows, args.stream), rows };
  }
  printTable(results, args.stream);
  const outDir = args.out ?? join(DEFAULT_OUT, startedAt.replace(/[:.]/g, '-'));
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'report.json'), JSON.stringify({ startedAt, set: resolve(args.set), engines: results }, null, 2));
  writeFileSync(join(outDir, 'report.md'), markdown(results, cases, args.stream));
  console.log(`\nレポート: ${outDir}/report.md と report.json`);
}

main().catch((error) => { console.error('失敗: ' + (error?.stack ?? error)); process.exitCode = 1; });
