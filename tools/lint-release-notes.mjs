// リリースノートの原稿（releases/）の lint。npm run lint（lint:notes）と CI の check から走らせる。
//
//   node tools/lint-release-notes.mjs                       断片（releases/unreleased/*.json）と版の原稿（releases/<版>.json）の形だけ見る
//   node tools/lint-release-notes.mjs --range <base>..<head> [--branch <枝>]
//       そのうえで、製品に入るパスを変えたのに新しい断片が無ければ止める（CI：PR は base..head、main は push の範囲）。
//       --branch が release/<版> なら、断片の代わりに版の原稿を見る（下の --version と同じ）
//   node tools/lint-release-notes.mjs --version <版>        releases/<版>.json があり（見える版なら題が日英ともある）、断片が残っていない（タグの Release の check）
//
// 止める条件は docs/releases.md の「リリースノート」の節。断片の形・集約・本文は scripts/release-notes.mjs。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDependencyOnlyChange, isShippingPath, readFragments, readReleases, RELEASES_DIR, UNRELEASED_DIR, VERSION_RE } from '../scripts/release-notes.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const USAGE = '使い方: node tools/lint-release-notes.mjs [--range <base>..<head>] [--branch <枝>] [--version <版>]';

export function parseArgs(argv) {
  const opts = { range: null, branch: null, version: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = argv[i + 1];
    if (a === '--range' && v) { opts.range = v; i++; }
    else if (a === '--branch' && v !== undefined) { opts.branch = v; i++; }
    else if (a === '--version' && v) { opts.version = v.replace(/^v/, ''); i++; }
    else throw new Error(USAGE);
  }
  if (opts.range) {
    // タグ（v0.1.19）は . を含むので、最初の .. で分ける（... は受けない）
    const m = /^(\S+?)\.\.(\S+)$/.exec(opts.range);
    if (!m || m[2].startsWith('.')) throw new Error(`--range は <base>..<head> にする: ${opts.range}`);
    opts.base = m[1]; opts.head = m[2];
  }
  if (opts.version && !VERSION_RE.test(opts.version)) throw new Error(`--version は X.Y.Z にする: ${opts.version}`);
  return opts;
}

/** 版の原稿の検査（release/<版> の枝・タグ）：releases/<版>.json があり、見える版なら題が日英とも書いてあり、断片が残っていない */
export function versionErrors(root, version, releases, fragmentFiles) {
  const errors = [];
  const r = releases.find((x) => x.version === version);
  const file = `${RELEASES_DIR}/${version}.json`;
  if (!fs.existsSync(path.join(root, file))) errors.push(`${file} がありません。node scripts/release.mjs prepare が断片から作る（題は --title-ja・--title-en）`);
  else if (r && r.visible !== false && !(r.title?.ja && r.title?.en)) errors.push(`${file}: 題（title.ja・title.en）を書く`);
  if (fragmentFiles.length) errors.push(`${UNRELEASED_DIR}/ に断片が残っています（${fragmentFiles.join(', ')}）。${file} に集めて消す`);
  return errors;
}

/**
 * 範囲の変更の検査：製品に入るパスを変えたのに、新しい断片（releases/unreleased/*.json）も新しい版の原稿（releases/<版>.json）も無ければ止める。
 * 依存の欄だけの変更（package.json の依存の欄・package-lock.json）は免除する。
 */
export function rangeErrors(changed, readAt) {
  const shipping = changed.filter((c) => isShippingPath(c.file));
  if (!shipping.length) return { errors: [], note: '製品に入るパスの変更は無い' };
  const added = (re) => changed.some((c) => c.status === 'A' && re.test(c.file));
  if (added(/^releases\/unreleased\/[^/]+\.json$/)) return { errors: [], note: `製品の変更 ${shipping.length} 件に断片がある` };
  if (added(/^releases\/[^/]+\.json$/)) return { errors: [], note: `製品の変更 ${shipping.length} 件は版の原稿に入っている` };
  if (isDependencyOnlyChange(shipping.map((c) => c.file), readAt)) return { errors: [], note: '依存の欄だけの変更なので断片は要らない' };
  return {
    errors: [[
      '製品に入るパスを変えたのに、リリースノートの断片がありません。',
      `${UNRELEASED_DIR}/<この変更だけの名前>.json を足してください（名前は英小文字・数字・ハイフン）。`,
      '使う人に見える変更なら { "kind": "better", "items": [{ "ja": "…。", "en": "…" }] }（kind は notice・new・better・fix、items は 1〜3）。',
      `見えない変更なら { "visible": false } だけ。対象: ${shipping.slice(0, 8).map((c) => c.file).join(', ')}${shipping.length > 8 ? ' ほか' : ''}`,
    ].join('\n')],
  };
}

export function lint(argv, { root = ROOT, git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) } = {}) {
  const opts = parseArgs(argv);
  const { fragments, errors: fragmentErrors } = readFragments(root);
  const { releases, errors: releaseErrors } = readReleases(root);
  const errors = [...fragmentErrors, ...releaseErrors];
  const notes = [];
  const dir = path.join(root, ...UNRELEASED_DIR.split('/'));
  const fragmentFiles = fs.existsSync(dir) ? fs.readdirSync(dir).map((n) => `${UNRELEASED_DIR}/${n}`) : [];
  const candidate = opts.branch?.startsWith('release/') ? opts.branch.slice('release/'.length) : null;
  const release = candidate && VERSION_RE.test(candidate) ? candidate : null;
  const version = opts.version ?? release;
  if (version) {
    errors.push(...versionErrors(root, version, releases, fragmentFiles));
    notes.push(`版 ${version} の原稿を見た`);
  } else if (opts.range) {
    const { base, head } = opts;
    const rows = git('diff', '--no-renames', '--name-status', '-z', base, head, '--').split('\0').filter(Boolean);
    const changed = [];
    for (let i = 0; i + 1 < rows.length; i += 2) changed.push({ status: rows[i], file: rows[i + 1] });
    const readAt = (file, side) => { try { return git('show', `${side === 'base' ? base : head}:${file}`); } catch { return null; } };
    const r = rangeErrors(changed, readAt);
    errors.push(...r.errors);
    if (r.note) notes.push(r.note);
  }
  notes.push(`断片 ${fragments.length} 件・版の原稿 ${releases.length} 件`);
  return { errors, notes };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { errors, notes } = lint(process.argv.slice(2));
    if (errors.length) {
      console.error(errors.map((e) => `- ${e}`).join('\n'));
      process.exit(1);
    }
    console.log(`release-notes: ${notes.join('・')}`);
  } catch (e) {
    console.error(`release-notes: ${e.message}`);
    process.exit(2);
  }
}
