// scripts/verify-mac-signing.cjs（Mac の Albireo.app の署名の確かめ）。codesign は偽物の出力で置き換え、Windows の runner でも走る。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { parseCodesignInfo, checkApp, nestedTargets, looseMachO, isMachO, readAppId, HELPER } = require('../../../scripts/verify-mac-signing.cjs');

const APP_ID = 'dev.example.app';
const APP = path.join('out', 'Example.app');
const HELPER_PATH = path.join(APP, HELPER);
const FRAMEWORKS = path.join(APP, 'Contents', 'Frameworks');
const LOOSE = path.join(APP, 'Contents', 'Resources', 'app', 'node_modules', 'x', 'x.node');

type Sig = { identifier?: string; team?: string; authority?: string; runtime?: boolean; adhoc?: boolean; plist?: boolean; timestamp?: boolean };

// codesign -dv --verbose=4 の出力の形を作る（値は架空）
function info({ identifier = APP_ID, team = 'TEAM000001', authority = 'Developer ID Application: Example (TEAM000001)', runtime = true, adhoc = false, plist = true, timestamp = true }: Sig = {}) {
  const flags = [adhoc ? 'adhoc' : '', runtime ? 'runtime' : ''].filter(Boolean).join(',') || 'none';
  return [
    'Executable=/x',
    `Identifier=${identifier}`,
    'Format=app bundle with Mach-O thin (arm64)',
    `CodeDirectory v=20500 size=100 flags=0x10000(${flags}) hashes=1+7 location=embedded`,
    ...(adhoc ? ['Signature=adhoc'] : [`Authority=${authority}`, 'Authority=Developer ID Certification Authority', 'Authority=Apple Root CA']),
    ...(timestamp && !adhoc ? ['Timestamp=Jan 1, 2026 at 0:00:00'] : []),
    plist ? 'Info.plist entries=30' : 'Info.plist=not bound',
    `TeamIdentifier=${adhoc ? 'not set' : team}`,
    'Sealed Resources version=2 rules=13 files=1',
  ].join('\n');
}

function run(sigs: Record<string, Sig | null>, options: { developerId?: boolean; verifyOk?: boolean; frameworks?: string[]; loose?: string[]; helper?: boolean } = {}) {
  const { developerId = false, verifyOk = true, frameworks = [], loose = [], helper = true } = options;
  return checkApp(APP, {
    developerId,
    appId: APP_ID,
    verify: () => ({ ok: verifyOk, output: verifyOk ? 'valid on disk' : 'a sealed resource is missing or invalid' }),
    info: (p: string) => {
      const sig = sigs[p];
      if (sig === null) return `${p}: code object is not signed at all`;
      return info(sig ?? {});
    },
    exists: (p: string) => (p === HELPER_PATH ? helper : p === FRAMEWORKS),
    readdir: () => frameworks,
    loose: () => loose.map((p) => ({ name: path.relative(APP, p), path: p })),
  });
}

const goodHelper = { identifier: `${APP_ID}.computer-helper` };

describe('parseCodesignInfo', () => {
  it('Developer ID の署名を読む', () => {
    const sig = parseCodesignInfo(info());
    expect(sig).toMatchObject({ identifier: APP_ID, teamId: 'TEAM000001', runtime: true, adhoc: false, infoPlistBound: true, timestamp: true });
    expect(sig.authorities[0]).toMatch(/^Developer ID Application/);
  });

  it('ad-hoc・Info.plist が結び付いていない署名を読む', () => {
    const sig = parseCodesignInfo(info({ adhoc: true, runtime: false, plist: false }));
    expect(sig).toMatchObject({ teamId: undefined, runtime: false, adhoc: true, infoPlistBound: false, timestamp: false });
  });

  it('署名されていないものは Identifier が無い', () => {
    expect(parseCodesignInfo('x: code object is not signed at all').identifier).toBeUndefined();
  });
});

describe('checkApp', () => {
  it('本体・ヘルパー・Frameworks・Resources の Mach-O が揃っていれば問題なし（--developer-id でも）', () => {
    const fw = path.join(FRAMEWORKS, 'Example Helper.app');
    const problems = run({ [HELPER_PATH]: goodHelper, [fw]: { identifier: 'x.helper' }, [LOOSE]: { identifier: 'x' } }, { developerId: true, frameworks: ['Example Helper.app', 'Other.txt'], loose: [LOOSE] });
    expect(problems).toEqual([]);
  });

  it('deep strict の確かめが通らなければ問題にする', () => {
    expect(run({ [HELPER_PATH]: goodHelper }, { verifyOk: false }).join('\n')).toMatch(/--deep --strict/);
  });

  it('本体の Identifier が appId でない・Info.plist が結び付いていない（Electron のまま）を問題にする', () => {
    const problems = run({ [APP]: { identifier: 'Electron', plist: false }, [HELPER_PATH]: goodHelper }).join('\n');
    expect(problems).toMatch(/本体の Identifier/);
    expect(problems).toMatch(/本体の Info\.plist/);
  });

  it('ヘルパーが無い・Team ID が違う・runtime が無い・Identifier が版ごとの名前を問題にする', () => {
    expect(run({}, { helper: false }).join('\n')).toMatch(/pleiad-computer-helper が無い/);
    const problems = run({ [HELPER_PATH]: { identifier: 'pleiad-computer-helper-abc123', team: 'TEAM000002', runtime: false, plist: false } }).join('\n');
    expect(problems).toMatch(/Team ID が本体と違う/);
    expect(problems).toMatch(/hardened runtime/);
    expect(problems).toMatch(/computer-helper でない/);
    expect(problems).toMatch(/Info\.plist が署名に結び付いていない/);
  });

  it('Resources の Mach-O が署名されていない・Team ID が違うと問題にする', () => {
    const other = path.join(APP, 'Contents', 'Resources', 'bin', 'tool');
    const problems = run({ [HELPER_PATH]: goodHelper, [LOOSE]: null, [other]: { identifier: 'tool', team: 'TEAM000002' } }, { loose: [LOOSE, other] }).join('\n');
    expect(problems).toMatch(/x\.node が署名されていない/);
    expect(problems).toMatch(/tool の Team ID が本体と違う/);
  });

  it('ad-hoc は --developer-id のときだけ問題にする', () => {
    const adhoc = { adhoc: true };
    const sigs = { [APP]: adhoc, [HELPER_PATH]: { ...goodHelper, adhoc: true } };
    expect(run(sigs)).toEqual([]);
    const problems = run(sigs, { developerId: true }).join('\n');
    expect(problems).toMatch(/Developer ID で署名されていない/);
    expect(problems).toMatch(/時刻印が無い/);
  });

  it('Developer ID でない証明書・時刻印の無い署名を --developer-id で問題にする', () => {
    const problems = run({ [APP]: { authority: 'Apple Development: Example', timestamp: false }, [HELPER_PATH]: goodHelper }, { developerId: true }).join('\n');
    expect(problems).toMatch(/本体 の証明書が Developer ID Application でない/);
    expect(problems).toMatch(/本体 に時刻印が無い/);
  });

  it('出力に Team ID を出さない', () => {
    const problems = run({ [HELPER_PATH]: { ...goodHelper, team: 'TEAM000002' } }, { developerId: true }).join('\n');
    expect(problems).not.toMatch(/TEAM00000/);
  });
});

describe('nestedTargets', () => {
  it('ヘルパーは必須、Frameworks の .app・.framework だけを拾う', () => {
    const list = nestedTargets(APP, { exists: (p: string) => p === FRAMEWORKS, readdir: () => ['A.app', 'B.framework', 'c.dylib'] });
    expect(list.map((t: { name: string }) => t.name)).toEqual([HELPER, path.join('Contents', 'Frameworks', 'A.app'), path.join('Contents', 'Frameworks', 'B.framework')]);
    expect(list[0]).toMatchObject({ required: true, present: false });
  });
});

describe('isMachO・looseMachO', () => {
  let dir = '';
  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    dir = '';
  });

  it('先頭の magic で Mach-O を見分け、.app・.framework の中には入らない', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'albireo-verify-'));
    const app = path.join(dir, 'Example.app');
    const res = path.join(app, 'Contents', 'Resources');
    const write = (rel: string, bytes: number[]) => {
      const file = path.join(res, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from([...bytes, 0, 0, 0, 0]));
      return file;
    };
    const thin = write(path.join('mod', 'a.node'), [0xcf, 0xfa, 0xed, 0xfe]);
    const fat = write(path.join('bin', 'tool'), [0xca, 0xfe, 0xba, 0xbe]);
    const text = write('readme.txt', [0x68, 0x65, 0x6c, 0x6c]);
    write(path.join('Inner.app', 'Contents', 'MacOS', 'Inner'), [0xcf, 0xfa, 0xed, 0xfe]);
    fs.writeFileSync(path.join(res, 'empty'), '');

    expect(isMachO(thin)).toBe(true);
    expect(isMachO(fat)).toBe(true);
    expect(isMachO(text)).toBe(false);
    expect(isMachO(path.join(res, 'empty'))).toBe(false);
    expect(isMachO(path.join(res, 'missing'))).toBe(false);
    const names = looseMachO(app).map((t: { name: string }) => t.name).sort();
    expect(names).toEqual([path.join('Contents', 'Resources', 'bin', 'tool'), path.join('Contents', 'Resources', 'mod', 'a.node')]);
  });

  it('Resources が無ければ空', () => {
    expect(looseMachO(path.join(os.tmpdir(), 'albireo-no-such.app'))).toEqual([]);
  });
});

describe('readAppId', () => {
  it('electron-builder.yml の appId を読む', () => {
    expect(readAppId()).toBe('dev.albireo.desktop');
  });
});
