// 自分の声を覚える欄（src/renderer/foundation/setup/voice-enroll.js）：マイクの失敗の言い分けと、それを使う画面の CSP
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const dict: Record<'ja' | 'en', Record<string, string>> = { ja: {}, en: {} };
const invoke = vi.fn(async (channel: string) => (channel === 'voice:enrollBegin' ? { ok: true } : undefined));
const sfx = vi.fn();
vi.stubGlobal('window', {
  Albireo: {
    i18n: { add: (d: typeof dict) => { Object.assign(dict.ja, d.ja); Object.assign(dict.en, d.en); }, t: (k: string) => dict.ja[k] ?? k },
    ui: { sfx },
  },
  albireo: { invoke },
});

let mod: typeof import('../../../src/renderer/foundation/setup/voice-enroll.js');
let CaptureError: typeof import('../../../src/renderer/voice/capture.mjs').CaptureError;
beforeAll(async () => {
  // @ts-expect-error 言葉を window.Albireo.i18n.add で足すだけのスクリプト（export が無い）
  await import('../../../src/renderer/foundation/setup/i18n.parts.js');
  mod = await import('../../../src/renderer/foundation/setup/voice-enroll.js');
  ({ CaptureError } = await import('../../../src/renderer/voice/capture.mjs'));
});
afterEach(() => { vi.restoreAllMocks(); invoke.mockClear(); sfx.mockClear(); });

describe('enrollFailReason', () => {
  it('capture.mjs の理由ごとに分ける', () => {
    expect(mod.enrollFailReason(new CaptureError('denied'))).toBe('denied');
    expect(mod.enrollFailReason(new CaptureError('no-device'))).toBe('nodevice');
    expect(mod.enrollFailReason(new CaptureError('busy'))).toBe('micbusy');
    expect(mod.enrollFailReason(new CaptureError('unavailable', new Error('AbortError')))).toBe('audio');
  });
  it('AudioContext の失敗など CaptureError でない例外は、マイクのせいにしない', () => {
    expect(mod.enrollFailReason(new DOMException('no ctx', 'NotSupportedError'))).toBe('audio');
    expect(mod.enrollFailReason(undefined)).toBe('audio');
  });
});

describe('失敗の言葉', () => {
  it('どの理由にも日本語と英語がある', () => {
    for (const key of Object.values(mod.ENROLL_FAIL_KEYS)) {
      expect(dict.ja[key], key).toBeTruthy();
      expect(dict.en[key], key).toBeTruthy();
    }
  });
  it('マイクと関係ない失敗では「マイクの許可」を確かめさせない', () => {
    const key = mod.ENROLL_FAIL_KEYS.audio;
    expect(dict.ja[key]).not.toMatch(/マイク|許可/);
    expect(dict.en[key]).not.toMatch(/mic|access|allow/i);
  });
  it('許可の案内は権限の拒否のときだけ', () => {
    const { denied, ...rest } = mod.ENROLL_FAIL_KEYS;
    expect(dict.ja[denied]).toMatch(/許可/);
    for (const key of Object.values(rest)) expect(dict.ja[key]).not.toMatch(/許可/);
  });
});

describe('createEnroll のマイクを開く失敗', () => {
  it('AudioContext が作れないときは audio で失敗し、例外を console.warn に出し、本体の覚える処理を取り消す', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const boom = new Error('AudioContext failed');
    vi.stubGlobal('AudioContext', class { constructor() { throw boom; } });
    const enroll = mod.createEnroll({ deviceId: () => 'mine' });
    await enroll.start();
    expect(enroll.state).toMatchObject({ phase: 'fail', reason: 'audio' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('audio'), boom, '');
    expect(invoke).toHaveBeenCalledWith('voice:enrollCancel');
  });
});

describe('声を覚える欄を使う画面の CSP', () => {
  const root = resolve(__dirname, '../../..');
  const csp = (file: string) => {
    const html = readFileSync(resolve(root, 'src/renderer', file), 'utf8');
    const content = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? '';
    return Object.fromEntries(content.split(';').map(p => p.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  };
  // capture.mjs は AudioWorklet を blob: の URL で読む。script-src に blob: が無いと addModule が AbortError で落ちる
  for (const file of ['settings.html', 'onboarding.html', 'voice.html']) {
    it(`${file} の script-src に blob: がある`, () => {
      expect(csp(file)['script-src']).toEqual(expect.arrayContaining(["'self'", 'blob:']));
    });
  }
});
