import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => tmpdir(), getAppPath: () => tmpdir() } }));
let choice: 'auto' | 'nano' | 'cohere-gpu' = 'cohere-gpu';
vi.mock('../../../src/main/store/settings', () => ({ loadSettings: () => ({ call: { stt: choice } }) }));

const original = Object.getOwnPropertyDescriptor(process, 'platform')!;
afterEach(() => {
  Object.defineProperty(process, 'platform', original);
  vi.resetModules();
});

it('Mac では GPU の文字起こしを出さず、Nano だけを使う', async () => {
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
  vi.resetModules();
  choice = 'cohere-gpu';
  const m = await import('../../../src/main/voice/downloads');
  expect(m.recognitionModel()).toBe(m.nano);
  const items = m.voiceDownloads();
  expect(items).toHaveLength(1);
  expect(items[0].label).toBe('Cohere Transcribe 2.0 Nano');
  const size = (spec: { files: readonly { bytes: number }[] }) => spec.files.reduce((n, f) => n + f.bytes, 0);
  expect(items[0].bytes).toBe(size(m.nano) + size(m.tts));
});

it.runIf(process.platform === 'win32' && process.arch === 'x64')('Windows x64 では GPU を選べる', async () => {
  choice = 'cohere-gpu';
  const m = await import('../../../src/main/voice/downloads');
  expect(m.recognitionModel()).toBe(m.gpu);
  const size = (spec: { files: readonly { bytes: number }[] }) => spec.files.reduce((n, f) => n + f.bytes, 0);
  expect(m.voiceDownloads()[0].bytes).toBe(size(m.gpu) + size(m.tts) + 30189743);
  choice = 'nano';
  expect(m.recognitionModel()).toBe(m.nano);
});
