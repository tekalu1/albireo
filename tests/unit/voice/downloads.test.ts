import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { VOICE_MODEL } from '../../../src/main/notes/voiceprint-model';

const paths = vi.hoisted(() => ({ userData: '', home: '' }));
vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => name === 'home' ? paths.home : paths.userData,
    getAppPath: () => paths.userData,
  },
}));
let choice: 'auto' | 'cohere-gpu' | 'cohere-nano' = 'cohere-gpu';
vi.mock('../../../src/main/store/settings', () => ({ loadSettings: () => ({ call: { stt: choice } }) }));

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const originalArch = Object.getOwnPropertyDescriptor(process, 'arch')!;
function setPlatform(platform: string, arch: string) {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  Object.defineProperty(process, 'arch', { value: arch, configurable: true });
}
let base = '';
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'albireo-voice-downloads-'));
  paths.userData = join(base, 'userData');
  paths.home = join(base, 'home');
  await mkdir(paths.userData, { recursive: true });
  await mkdir(paths.home, { recursive: true });
});
afterEach(async () => {
  Object.defineProperty(process, 'platform', originalPlatform);
  Object.defineProperty(process, 'arch', originalArch);
  vi.resetModules();
  if (base) await rm(base, { recursive: true, force: true });
  base = '';
});

const size = (spec: { files: readonly { bytes: number }[] }) => spec.files.reduce((n, f) => n + f.bytes, 0);

it('Apple Silicon の Mac では 2B（Metal）を既定にし、Metal 版の実行ファイルも数える', async () => {
  setPlatform('darwin', 'arm64');
  vi.resetModules();
  choice = 'auto';
  const m = await import('../../../src/main/voice/downloads');
  expect(m.recognitionModel()).toBe(m.gpu);
  expect(m.voiceDownloads()[0].label).toBe('Cohere Transcribe 2.0');
  expect(m.voiceDownloads()[0].bytes).toBe(size(m.gpu) + size(m.tts) + VOICE_MODEL.bytes + 6790212);
  choice = 'cohere-gpu';
  expect(m.recognitionModel()).toBe(m.gpu);
  choice = 'cohere-nano';
  expect(m.recognitionModel()).toBe(m.nano);
});

it('Intel Mac では 2B を使わず、Nano だけを使う', async () => {
  setPlatform('darwin', 'x64');
  vi.resetModules();
  choice = 'cohere-gpu';
  const m = await import('../../../src/main/voice/downloads');
  expect(m.recognitionModel()).toBe(m.nano);
  const items = m.voiceDownloads();
  expect(items).toHaveLength(1);
  expect(items[0].label).toBe('Cohere Transcribe 2.0 Nano');
  expect(items[0].bytes).toBe(size(m.nano) + size(m.tts) + VOICE_MODEL.bytes);
});

it('Windows x64 では GPU の 2B を選べ、GPU なしの既定は Nano Q8 GGUF（speech.cpp の CPU）になる', async () => {
  setPlatform('win32', 'x64');
  vi.resetModules();
  choice = 'cohere-gpu';
  const m = await import('../../../src/main/voice/downloads');
  expect(m.recognitionModel()).toBe(m.gpu);
  expect(m.voiceDownloads()[0].bytes).toBe(size(m.gpu) + size(m.tts) + VOICE_MODEL.bytes + 30189743);
  choice = 'cohere-nano';
  expect(m.recognitionModel()).toBe(m.nano);
  expect(m.nano.id).toBe('cohere-transcribe-2.0-nano');
  expect(m.nano.files[0].file).toBe('cohere-transcribe-456M-v2.0-Q8_0.gguf');
  expect(m.voiceDownloads()[0].label).toBe('Cohere Transcribe 2.0 Nano');
  expect(m.voiceDownloads()[0].bytes).toBe(size(m.nano) + size(m.tts) + VOICE_MODEL.bytes + 30189743);
});

const asset = {
  file: 'voice.bin', url: 'https://example.invalid/voice', bytes: 6,
  sha256: createHash('sha256').update('abcdef').digest('hex'),
};
const spec = { dirName: 'model', files: [asset] };
async function putModel(dirName: '.pleiad' | '.agent-host') {
  const dir = join(paths.home, dirName, 'voice-models', spec.dirName);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, asset.file), 'abcdef');
  return dir;
}

it('Pleiad の今のデータ置き場にある音声モデルを使う', async () => {
  const dir = await putModel('.pleiad');
  const m = await import('../../../src/main/voice/downloads');
  expect(await m.modelPath(spec)).toBe(dir);
});

it('Pleiad の前のデータ置き場にある音声モデルも使う', async () => {
  const dir = await putModel('.agent-host');
  const m = await import('../../../src/main/voice/downloads');
  expect(await m.modelPath(spec)).toBe(dir);
});
