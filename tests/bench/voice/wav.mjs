// 計測ハーネスの WAV の読み書き。アプリと同じ 16kHz・モノラル・16bit PCM だけを扱う。
import { readFileSync, writeFileSync } from 'node:fs';

export const SAMPLE_RATE = 16_000;

/** 16kHz・モノラル・16bit PCM の WAV を読む。ほかの形は変換方法を添えて失敗する */
export function readWav16kMono(path) {
  const b = readFileSync(path);
  if (b.length < 12 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error(`${path}: WAV ではない`);
  let p = 12, fmt, dataAt = -1, dataLen = 0;
  while (p + 8 <= b.length) {
    const id = b.toString('ascii', p, p + 4);
    const len = b.readUInt32LE(p + 4);
    if (id === 'fmt ') {
      fmt = {
        format: b.readUInt16LE(p + 8), channels: b.readUInt16LE(p + 10), rate: b.readUInt32LE(p + 12),
        blockAlign: b.readUInt16LE(p + 20), bits: b.readUInt16LE(p + 22),
      };
    }
    if (id === 'data') { dataAt = p + 8; dataLen = Math.min(len, b.length - dataAt); break; }
    p += 8 + len + (len % 2);
  }
  if (!fmt || dataAt < 0) throw new Error(`${path}: WAV の fmt / data が見つからない`);
  if (fmt.format !== 1 || fmt.channels !== 1 || fmt.rate !== SAMPLE_RATE || fmt.bits !== 16) {
    throw new Error(`${path}: 16kHz・モノラル・16bit PCM にしてください（変換例: afconvert -f WAVE -d LEI16@16000 -c 1 in.wav out.wav / ffmpeg -i in.wav -ar 16000 -ac 1 -sample_fmt s16 out.wav）`);
  }
  const pcm = Buffer.from(b.subarray(dataAt, dataAt + dataLen));
  return { pcm, ms: pcm.length / 2 / (SAMPLE_RATE / 1000) };
}

/** 16kHz・モノラル・16bit PCM の WAV を書く */
export function writeWav16kMono(path, pcm) {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'ascii');
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write('WAVE', 8, 'ascii');
  head.write('fmt ', 12, 'ascii');
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);        // PCM
  head.writeUInt16LE(1, 22);        // モノラル
  head.writeUInt32LE(SAMPLE_RATE, 24);
  head.writeUInt32LE(SAMPLE_RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36, 'ascii');
  head.writeUInt32LE(pcm.length, 40);
  writeFileSync(path, Buffer.concat([head, pcm]));
}

/** s16le の PCM を -1〜1 の Float32Array にする（エンジンに渡す形） */
export function toFloat32(pcm) {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const samples = new Float32Array(pcm.byteLength / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
  return samples;
}
