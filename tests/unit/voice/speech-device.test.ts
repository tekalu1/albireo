import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { childOptions, pickCpu, pickDevice } from '../../../src/main/voice/stt-speech.mjs';

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const originalExecPath = Object.getOwnPropertyDescriptor(process, 'execPath')!;
afterEach(() => {
  Object.defineProperty(process, 'platform', originalPlatform);
  Object.defineProperty(process, 'execPath', originalExecPath);
});
function host(platform: string, executable: string) {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  Object.defineProperty(process, 'execPath', { value: executable, configurable: true });
}

it('Windows は NVIDIA の Vulkan を空きメモリーの多い順に選ぶ', () => {
  const devices = [
    { name: 'CPU', description: 'Ryzen', kind: 'cpu', memory_free: 0 },
    { name: 'Vulkan0', description: 'AMD Radeon', kind: 'gpu', memory_free: 8_000 },
    { name: 'Vulkan1', description: 'NVIDIA GeForce RTX 4070', kind: 'gpu', memory_free: 2_000 },
    { name: 'Vulkan2', description: 'NVIDIA GeForce RTX 4080', kind: 'gpu', memory_free: 5_000 },
  ];
  expect(pickDevice(devices, 'win32')?.name).toBe('Vulkan2');
});

it('Mac は Metal の装置（MTL0）を選ぶ', () => {
  const devices = [
    { name: 'CPU', description: 'Apple M6', kind: 'cpu', memory_free: 34_000 },
    { name: 'MTL0', description: 'Apple M6', kind: 'gpu', memory_free: 26_000 },
  ];
  expect(pickDevice(devices, 'darwin')?.name).toBe('MTL0');
});

it('当てはまる GPU が無ければ選ばない', () => {
  expect(pickDevice([{ name: 'CPU', description: 'x', kind: 'cpu' }], 'win32')).toBeUndefined();
  expect(pickDevice([{ name: 'Vulkan0', description: 'AMD Radeon', kind: 'gpu' }], 'win32')).toBeUndefined();
  expect(pickDevice([{ name: 'CPU', description: 'Apple M6', kind: 'cpu' }], 'darwin')).toBeUndefined();
});

it('CPU の装置を選ぶ（GPU の無い Windows の Nano Q8）', () => {
  const devices = [
    { name: 'CPU', description: 'Ryzen', kind: 'cpu' },
    { name: 'Vulkan1', description: 'NVIDIA GeForce RTX 4070', kind: 'gpu' },
  ];
  expect(pickCpu(devices)?.name).toBe('CPU');
  expect(pickCpu([devices[1]])).toBeUndefined();
});

it('Windows では Electron 本体のフォルダーを子プロセスの作業フォルダーにする', () => {
  const executable = join('electron-dist', 'bin', 'electron.exe');
  host('win32', executable);
  expect(childOptions().cwd).toBe(dirname(executable));
});

it('Mac と Linux では子プロセスの作業フォルダーを変えない', () => {
  for (const platform of ['darwin', 'linux']) {
    host(platform, join('electron-dist', 'bin', 'electron'));
    expect(childOptions().cwd).toBeUndefined();
  }
});
