#!/usr/bin/env node
// 動作確認用の試験セットを macOS の合成音声（say）で作る。固定の文と条件（clean / fast / quiet / noise）を出力する。
// 合成音声は実マイクより聞き取りやすい。ここで出た数字はハーネスの動作確認用で、精度の判断には使わない
// （実マイクで録音したセットを sets/recorded-template.jsonl に沿って作って --set で渡す）。
//
//   node tests/bench/voice/make-samples.mjs [--out temporary/stt-bench/sample-ja-en] [--ja-voice Kyoko] [--en-voice Samantha]
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readWav16kMono, writeWav16kMono, SAMPLE_RATE } from './wav.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const DEFAULT_OUT = join(ROOT, 'temporary', 'stt-bench', 'sample-ja-en');
const FAST_RATE = 300;          // say の -r（1 分あたりの語数。日本語の声では速さの指定として効く）
const QUIET_GAIN = 0.3;         // 小声: 振幅を 0.3 倍（アプリの声のしきい値 RMS 0.012 を超える程度に残す）
const NOISE_SNR_DB = 12;        // 雑音: 声の RMS に対して 12dB 下の白色雑音を足す
const NOISE_SEED = 0x5eed;      // 雑音の乱数の種（毎回同じ音にする）
const TRIANGULAR_RMS = 0.408;   // 一様乱数 2 つの和 − 1 の RMS

// 固定の文（issue #13 の例と、よくある頼み）。正解の表記はここが基準になる
const TEXTS = [
  { key: 'ja-issue', lang: 'ja', text: 'イシュー13に対応したい' },
  { key: 'ja-albireo', lang: 'ja', text: 'アルビレオを起動して' },
  { key: 'ja-sashite', lang: 'ja', text: 'マイクを指して' },
  { key: 'ja-gijiroku', lang: 'ja', text: '議事録を取っておいて' },
  { key: 'ja-github', lang: 'ja', text: 'GitHubのイシュー13を見せて' },
  { key: 'ja-worktree', lang: 'ja', text: 'ワークツリーを作って、mainブランチの変更をレビューしてほしい' },
  { key: 'en-issue', lang: 'en', text: 'Open issue thirteen on GitHub' },
  { key: 'en-notes', lang: 'en', text: 'Take meeting notes and summarize the action items for the team' },
];
const VARIANTS = [
  { condition: 'clean', keys: TEXTS.map(t => t.key) },
  { condition: 'fast', rate: FAST_RATE, keys: ['ja-issue', 'ja-albireo', 'ja-github', 'en-issue'] },
  { condition: 'quiet', gain: QUIET_GAIN, keys: ['ja-issue', 'ja-albireo', 'ja-github'] },
  { condition: 'noise', snrDb: NOISE_SNR_DB, keys: ['ja-issue', 'ja-albireo', 'ja-github', 'en-issue'] },
];

function parseArgs(argv) {
  const args = { out: DEFAULT_OUT, jaVoice: 'Kyoko', enVoice: 'Samantha' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = argv[i + 1];
    if (a === '--out') { args.out = resolve(v); i++; }
    else if (a === '--ja-voice') { args.jaVoice = v; i++; }
    else if (a === '--en-voice') { args.enVoice = v; i++; }
    else if (a === '-h' || a === '--help') { console.log('node tests/bench/voice/make-samples.mjs [--out <dir>] [--ja-voice 名前] [--en-voice 名前]'); process.exit(0); }
    else throw new Error(`知らない引数: ${a}`);
  }
  return args;
}

function voices() {
  const list = execFileSync('say', ['-v', '?'], { encoding: 'utf8' });
  return new Set(list.split('\n').map(line => line.trim().split(/\s+/)[0]).filter(Boolean));
}

function synthesize(voice, text, rate, tmp, name) {
  const aiff = join(tmp, name + '.aiff'), wav = join(tmp, name + '.wav');
  const sayArgs = ['-v', voice, ...(rate ? ['-r', String(rate)] : []), '-o', aiff, text];
  execFileSync('say', sayArgs, { stdio: 'pipe' });
  execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', aiff, wav], { stdio: 'pipe' });
  return readWav16kMono(wav).pcm;
}

function scale(pcm, gain) {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const out = Buffer.alloc(pcm.length);
  for (let i = 0; i < pcm.length; i += 2) {
    const v = Math.max(-32768, Math.min(32767, Math.round(view.getInt16(i, true) * gain)));
    out.writeInt16LE(v, i);
  }
  return out;
}

function rms(pcm) {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let sum = 0;
  const n = pcm.length / 2;
  for (let i = 0; i < n; i++) { const v = view.getInt16(i * 2, true) / 32768; sum += v * v; }
  return Math.sqrt(sum / n);
}

function addNoise(pcm, snrDb) {
  const speech = rms(pcm);
  const noise = speech / Math.pow(10, snrDb / 20);
  const scaleBy = (noise / TRIANGULAR_RMS) * 32768;
  let s = NOISE_SEED;
  const rand = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) / 4294967296); };
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const out = Buffer.alloc(pcm.length);
  for (let i = 0; i < pcm.length; i += 2) {
    const v = view.getInt16(i, true) + (rand() + rand() - 1) * scaleBy;
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v))), i);
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (process.platform !== 'darwin') throw new Error('make-samples.mjs は macOS 専用（say と afconvert を使う）。録音した WAV を置いて --set で使ってください');
  const have = voices();
  for (const [flag, voice] of [['--ja-voice', args.jaVoice], ['--en-voice', args.enVoice]]) {
    if (!have.has(voice)) throw new Error(`${flag} の声「${voice}」が無い（say -v '?' で一覧。日本語の例: Kyoko / Eddy / Flo）`);
  }
  mkdirSync(args.out, { recursive: true });
  const tmp = mkdtempSync(join(tmpdir(), 'albireo-samples-'));
  const manifest = [];
  try {
    for (const variant of VARIANTS) {
      for (const key of variant.keys) {
        const t = TEXTS.find(x => x.key === key);
        const voice = t.lang === 'ja' ? args.jaVoice : args.enVoice;
        let pcm = synthesize(voice, t.text, variant.rate, tmp, `${key}-${variant.condition}`);
        if (variant.gain) pcm = scale(pcm, variant.gain);
        if (variant.snrDb) pcm = addNoise(pcm, variant.snrDb);
        const id = `${key}-${variant.condition}`;
        const file = `${id}.wav`;
        writeWav16kMono(join(args.out, file), pcm);
        manifest.push(JSON.stringify({ id, lang: t.lang, text: t.text, file, condition: variant.condition }));
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  writeFileSync(join(args.out, 'manifest.jsonl'), manifest.join('\n') + '\n');
  console.log(`${manifest.length} 件を ${args.out} に書いた（ja=${args.jaVoice}, en=${args.enVoice}）。合成音声のセットは動作確認用。`);
}

try { main(); } catch (error) { console.error('失敗: ' + (error?.message ?? error)); process.exitCode = 1; }
