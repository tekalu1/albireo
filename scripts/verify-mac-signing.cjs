// Mac の Albireo.app の署名を確かめる（Release の Mac のジョブと、手元で署名して組み立てたあとに使う）。
//   node scripts/verify-mac-signing.cjs [--developer-id] <Albireo.app> [<Albireo.app> ...]
// 確かめること:
//   - codesign --verify --deep --strict が通る
//   - 本体の Identifier が electron-builder.yml の appId で、Info.plist が署名に結び付いている（bound）
//   - 本体・PC 操作のヘルパー（Contents/Helpers/pleiad-computer-helper）・Contents/Frameworks の中の Helper と Framework が
//     すべて同じ Team ID で、hardened runtime（flags に runtime）が付いている
//     （TCC の許可は本体に付き、ヘルパーは本体の許可で動く。署名がずれると、許可したのに操作できない・別の主体として扱われる）
//   - ヘルパーの Identifier が <appId>.computer-helper で、埋め込んだ Info.plist が署名に結び付いている（版ごとに変わらない）
//   - Contents/Resources の下のばらの Mach-O（app.asar.unpacked の .node・dylib、同梱の実行ファイル）も、署名され、
//     本体と同じ Team ID で hardened runtime が付いている（--deep の確かめはこれらを見ない。hardened runtime の
//     library validation は Team ID の違う .node・dylib の読み込みを拒む）
//   - --developer-id のときは、さらに Developer ID Application の証明書で、時刻印（公証に要る）があり、Team ID が空でない
// Team ID や証明書の名前は出力しない（公開リポジトリの Actions のログに残さない）。比べるだけにする。
'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const HELPER = path.join('Contents', 'Helpers', 'pleiad-computer-helper');
/** ヘルパーに埋め込んだ Info.plist（desktop/computer/mac/Support/）の CFBundleIdentifier。版ごとに変わらない署名の Identifier */
const HELPER_ID_SUFFIX = '.computer-helper';

/** codesign -dv --verbose=4 の出力（標準エラー）を読む */
function parseCodesignInfo(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const value = (key) => {
    const line = lines.find((l) => l.startsWith(`${key}=`));
    return line === undefined ? undefined : line.slice(key.length + 1).trim();
  };
  const team = value('TeamIdentifier');
  const codeDirectory = lines.find((l) => l.startsWith('CodeDirectory ')) ?? '';
  const flags = /flags=0x[0-9a-f]+\(([^)]*)\)/i.exec(codeDirectory)?.[1] ?? '';
  return {
    identifier: value('Identifier'),
    teamId: team && team !== 'not set' ? team : undefined,
    authorities: lines.filter((l) => l.startsWith('Authority=')).map((l) => l.slice('Authority='.length).trim()),
    runtime: flags.split(',').map((f) => f.trim()).includes('runtime'),
    adhoc: value('Signature') === 'adhoc' || flags.split(',').map((f) => f.trim()).includes('adhoc'),
    infoPlistBound: lines.some((l) => /^Info\.plist entries=\d+/.test(l)),
    timestamp: lines.some((l) => l.startsWith('Timestamp=')),
  };
}

/** electron-builder.yml の appId（YAML を全部読まず、1 行だけ見る） */
function readAppId(root = path.resolve(__dirname, '..')) {
  const text = fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8');
  return /^appId:\s*(\S+)\s*$/m.exec(text)?.[1];
}

/** 確かめる入れ子の署名（ヘルパーと Frameworks の中の .app・.framework） */
function nestedTargets(app, { exists = fs.existsSync, readdir = (p) => fs.readdirSync(p) } = {}) {
  const list = [];
  const helper = path.join(app, HELPER);
  list.push({ name: HELPER, path: helper, required: true, present: exists(helper) });
  const frameworks = path.join(app, 'Contents', 'Frameworks');
  if (exists(frameworks)) {
    for (const entry of readdir(frameworks)) {
      if (entry.endsWith('.app') || entry.endsWith('.framework')) {
        list.push({ name: path.join('Contents', 'Frameworks', entry), path: path.join(frameworks, entry), required: false, present: true });
      }
    }
  }
  return list;
}

// Mach-O の先頭の 4 バイト（32/64 bit の両方のバイト順と、universal の fat）
const MACHO_MAGICS = new Set(['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe', 'bebafeca']);
const MAGIC_BYTES = 4;

/** ファイルの先頭が Mach-O か */
function isMachO(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(MAGIC_BYTES);
    if (fs.readSync(fd, buf, 0, MAGIC_BYTES, 0) < MAGIC_BYTES) return false;
    return MACHO_MAGICS.has(buf.toString('hex'));
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** Contents/Resources の下のばらの Mach-O（.app・.framework の中は入れ子の署名で見るので入らない） */
function looseMachO(app, { walk = walkFiles, machO = isMachO } = {}) {
  const resources = path.join(app, 'Contents', 'Resources');
  return walk(resources).filter((file) => machO(file)).map((file) => ({ name: path.relative(app, file), path: file }));
}

function walkFiles(dir) {
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!/\.(app|framework)$/.test(entry.name)) out.push(...walkFiles(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

/** codesign を走らせ、標準出力と標準エラーをまとめて返す（-dv の情報は標準エラーに出る） */
function codesign(args) {
  const result = spawnSync('codesign', args, { encoding: 'utf8' });
  return { ok: result.status === 0, output: `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ? result.error.message : ''}` };
}
const defaultVerify = (app) => codesign(['--verify', '--deep', '--strict', '--verbose=2', app]);
const defaultInfo = (target) => codesign(['-dv', '--verbose=4', target]).output;

/**
 * 1 つの .app を確かめる。見つかった問題の文の配列を返す（空なら良い）
 * @param {string} app
 * @param {{ developerId?: boolean, appId?: string, verify?: (app: string) => { ok: boolean, output: string }, info?: (p: string) => string, exists?: Function, readdir?: Function, loose?: (app: string) => { name: string, path: string }[] }} options
 */
function checkApp(app, { developerId = false, appId = readAppId(), verify, info = defaultInfo, exists, readdir, loose = looseMachO } = {}) {
  const problems = [];
  const deep = (verify ?? defaultVerify)(app);
  if (!deep.ok) problems.push(`codesign --verify --deep --strict が通らない: ${String(deep.output).trim().split('\n').slice(-3).join(' / ')}`);
  const main = parseCodesignInfo(info(app));
  if (appId && main.identifier !== appId) problems.push(`本体の Identifier が appId（${appId}）でない: ${main.identifier ?? '（無い）'}`);
  if (!main.infoPlistBound) problems.push('本体の Info.plist が署名に結び付いていない（Info.plist=not bound）');
  const checkOne = (name, sig) => {
    if (!sig.runtime) problems.push(`${name} に hardened runtime が付いていない`);
    if (developerId) {
      if (sig.adhoc || !sig.teamId) problems.push(`${name} が Developer ID で署名されていない（ad-hoc か Team ID が無い）`);
      if (!sig.authorities[0]?.startsWith('Developer ID Application')) problems.push(`${name} の証明書が Developer ID Application でない`);
      if (!sig.timestamp) problems.push(`${name} に時刻印が無い（公証できない）`);
    }
  };
  checkOne('本体', main);
  for (const target of nestedTargets(app, { ...(exists ? { exists } : {}), ...(readdir ? { readdir } : {}) })) {
    if (!target.present) {
      if (target.required) problems.push(`${target.name} が無い`);
      continue;
    }
    const sig = parseCodesignInfo(info(target.path));
    if (sig.teamId !== main.teamId) problems.push(`${target.name} の Team ID が本体と違う`);
    if (target.name === HELPER && appId) {
      if (sig.identifier !== `${appId}${HELPER_ID_SUFFIX}`) problems.push(`${HELPER} の Identifier が ${appId}${HELPER_ID_SUFFIX} でない: ${sig.identifier ?? '（無い）'}`);
      if (!sig.infoPlistBound) problems.push(`${HELPER} の Info.plist が署名に結び付いていない`);
    }
    checkOne(target.name, sig);
  }
  for (const target of loose(app)) {
    const sig = parseCodesignInfo(info(target.path));
    if (!sig.identifier) {
      problems.push(`${target.name} が署名されていない`);
      continue;
    }
    if (sig.teamId !== main.teamId) problems.push(`${target.name} の Team ID が本体と違う`);
    checkOne(target.name, sig);
  }
  return problems;
}

function main(argv) {
  const developerId = argv.includes('--developer-id');
  const apps = argv.filter((a) => a !== '--developer-id');
  if (!apps.length) {
    console.error('使い方: node scripts/verify-mac-signing.cjs [--developer-id] <Albireo.app> ...');
    return 2;
  }
  let failed = false;
  for (const app of apps) {
    const problems = checkApp(app, { developerId });
    if (problems.length) {
      failed = true;
      console.error(`NG: ${app}`);
      for (const p of problems) console.error(`  - ${p}`);
    } else {
      console.log(`OK: ${app}（本体・ヘルパー・Frameworks・Resources の Mach-O が同じ Team ID と hardened runtime${developerId ? '・Developer ID・時刻印' : ''}）`);
    }
  }
  return failed ? 1 : 0;
}

module.exports = { parseCodesignInfo, checkApp, nestedTargets, looseMachO, isMachO, readAppId, HELPER };
if (require.main === module) process.exit(main(process.argv.slice(2)));
