// 議事録の録音（src/renderer/voice/notes-capture.mjs）：障害からの開き直しが重ならないこと
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRecorder } from '../../../src/renderer/voice/notes-capture.mjs';

type Track = { readyState: string; stop: ReturnType<typeof vi.fn>; onended: (() => void) | null };

function makeContext(close: () => Promise<void>) {
  return {
    state: 'running', sampleRate: 48000, destination: {},
    audioWorklet: { addModule: vi.fn(async () => {}) },
    createMediaStreamSource: vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() })),
    createGain: vi.fn(() => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() })),
    close: vi.fn(close),
    onstatechange: null as null | (() => void),
  };
}

let getUserMedia: ReturnType<typeof vi.fn>;
let contexts: ReturnType<typeof makeContext>[];
let tracks: Track[];
let closes: (() => Promise<void>)[];

beforeEach(() => {
  contexts = [];
  tracks = [];
  closes = [];
  getUserMedia = vi.fn(async () => {
    const track: Track = { readyState: 'live', stop: vi.fn(), onended: null };
    tracks.push(track);
    return { getAudioTracks: () => [track], getTracks: () => [track] };
  });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('AudioContext', class {
    constructor() {
      const close = closes.shift() ?? (() => Promise.resolve());
      const context = makeContext(close);
      contexts.push(context);
      return context;
    }
  });
  vi.stubGlobal('AudioWorkletNode', class { port = { onmessage: null }; connect = vi.fn(); disconnect = vi.fn(); });
  vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: vi.fn(() => 'blob:test'), revokeObjectURL: vi.fn() }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('マイクと AudioContext から続けて障害が届いても、開き直しは 1 回にまとめる', async () => {
  let finishClose!: () => void;
  closes.push(() => new Promise<void>(resolve => { finishClose = resolve; }));
  const onSystem = vi.fn();
  const onFailure = vi.fn();
  const recorder = createRecorder({ onFrame: vi.fn(), onSystem, onFailure, arm: async () => false });
  await recorder.start({ micId: '', system: false });
  expect(getUserMedia).toHaveBeenCalledTimes(1);

  const first = contexts[0];
  first.state = 'suspended';
  const changed = first.onstatechange!;
  const ended = tracks[0].onended!;
  // 両方の通知が、片付けが終わる前に届いた
  changed();
  ended();
  finishClose();

  await vi.waitFor(() => expect(onSystem).toHaveBeenCalledTimes(1));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(getUserMedia).toHaveBeenCalledTimes(2);
  expect(onFailure).not.toHaveBeenCalled();
  await recorder.stop();
});
