// マイクの取り込み（src/renderer/voice/capture.mjs）：getUserMedia の失敗の分け方と、選んだマイクが無いときの既定のマイクへの切り替え
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CaptureError, captureErrorReason, createCapture } from '../../../src/renderer/voice/capture.mjs';

const named = (name: string) => Object.assign(new Error(name), { name });
const fakeStream = () => ({ getTracks: () => [{ stop: vi.fn() }] });

/** AudioWorklet まで通る AudioContext の代わり。addModule を差し替えて Worklet の読み込みの失敗を作る */
function fakeContext(addModule = vi.fn(async () => {})) {
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn(), gain: { value: 1 } });
  return {
    state: 'running', sampleRate: 48000, destination: {},
    resume: vi.fn(async () => {}),
    audioWorklet: { addModule },
    createMediaStreamSource: vi.fn(node),
    createGain: vi.fn(node),
  };
}

let getUserMedia: ReturnType<typeof vi.fn>;
beforeEach(() => {
  getUserMedia = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('AudioWorkletNode', class { port = { onmessage: null }; connect = vi.fn(); disconnect = vi.fn(); });
  vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: vi.fn(() => 'blob:test'), revokeObjectURL: vi.fn() }));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const asked = (call: number) => getUserMedia.mock.calls[call][0].audio.deviceId;

describe('captureErrorReason', () => {
  it('権限・機器なし・使用中・それ以外を分ける', () => {
    expect(captureErrorReason(named('NotAllowedError'))).toBe('denied');
    expect(captureErrorReason(named('SecurityError'))).toBe('denied');
    expect(captureErrorReason(named('NotFoundError'))).toBe('no-device');
    expect(captureErrorReason(named('OverconstrainedError'))).toBe('no-device');
    expect(captureErrorReason(named('NotReadableError'))).toBe('busy');
    expect(captureErrorReason(new TypeError('x'))).toBe('unavailable');
  });
});

describe('createCapture の選んだマイクが無いとき', () => {
  for (const name of ['NotFoundError', 'OverconstrainedError']) {
    it(`fallback なら ${name} のあと既定のマイク（deviceId なし）で開き直す`, async () => {
      getUserMedia.mockRejectedValueOnce(named(name)).mockResolvedValueOnce(fakeStream());
      const cap = createCapture({ context: fakeContext() as never, deviceId: 'gone', fallback: true, onFrame() {} });
      await cap.start();
      expect(getUserMedia).toHaveBeenCalledTimes(2);
      expect(asked(0)).toEqual({ exact: 'gone' });
      expect(asked(1)).toBeUndefined();
      expect(console.warn).toHaveBeenCalled();
    });
  }

  it('fallback が無ければ（通話）no-device で落ち、既定のマイクは開かない', async () => {
    getUserMedia.mockRejectedValueOnce(named('NotFoundError'));
    const cap = createCapture({ context: fakeContext() as never, deviceId: 'gone', onFrame() {} });
    await expect(cap.start()).rejects.toMatchObject({ name: 'CaptureError', reason: 'no-device' });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('既定のマイクも無ければ no-device で落ちる（開き直しは 1 回だけ）', async () => {
    getUserMedia.mockRejectedValue(named('NotFoundError'));
    const cap = createCapture({ context: fakeContext() as never, deviceId: 'gone', fallback: true, onFrame() {} });
    await expect(cap.start()).rejects.toMatchObject({ reason: 'no-device' });
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  it('権限が無いときは既定のマイクへ切り替えない', async () => {
    getUserMedia.mockRejectedValueOnce(named('NotAllowedError'));
    const cap = createCapture({ context: fakeContext() as never, deviceId: 'mine', fallback: true, onFrame() {} });
    await expect(cap.start()).rejects.toMatchObject({ reason: 'denied' });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });
});

describe('createCapture の Worklet の読み込み', () => {
  it('addModule の失敗（CSP で blob: が拒まれた AbortError など）は、使用中ではなく unavailable にし、元の例外を cause に残す', async () => {
    const abort = named('AbortError');
    getUserMedia.mockResolvedValueOnce(fakeStream());
    const cap = createCapture({ context: fakeContext(vi.fn(async () => { throw abort; })) as never, onFrame() {} });
    const error = await cap.start().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CaptureError);
    expect(error).toMatchObject({ reason: 'unavailable', cause: abort });
  });

  it('Worklet を blob: の URL で読む（画面の CSP の script-src に blob: が要る）', async () => {
    getUserMedia.mockResolvedValueOnce(fakeStream());
    const addModule = vi.fn(async () => {});
    await createCapture({ context: fakeContext(addModule) as never, onFrame() {} }).start();
    expect(addModule).toHaveBeenCalledWith('blob:test');
  });
});

describe('createCapture のマイクが途中で切れたとき', () => {
  it('自分のトラックが終わったら onEnded を呼ぶ。stop の後・stop したトラックの終わりでは呼ばない', async () => {
    const track = { stop: vi.fn(), onended: null as null | (() => void) };
    getUserMedia.mockResolvedValueOnce({ getTracks: () => [track], getAudioTracks: () => [track] });
    const ended = vi.fn();
    const cap = createCapture({ context: fakeContext() as never, onFrame() {}, onEnded: ended });
    await cap.start();
    expect(track.onended).toBeTypeOf('function');
    track.onended!();
    expect(ended).toHaveBeenCalledTimes(1);
    await cap.stop();
    expect(track.onended).toBeNull();
    expect(track.stop).toHaveBeenCalled();
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('呼び出し側から渡したトラック（チャンネルの通話）の終わりは見張らない', async () => {
    const track = { stop: vi.fn(), onended: null as null | (() => void) };
    const ended = vi.fn();
    class Stream { getTracks() { return [track]; } getAudioTracks() { return [track]; } }
    const cap = createCapture({ context: fakeContext() as never, onFrame() {}, track: track as never, onEnded: ended, MediaStreamImpl: Stream as never });
    await cap.start();
    expect(track.onended).toBeNull();
    expect(ended).not.toHaveBeenCalled();
  });
});
