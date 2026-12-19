// リリースノートの原稿（releases/）の形の検査・集約・GitHub の Release の本文と添付。electron を読み込まない（node だけで動く）。
// 手本は Pleiad の scripts/release-notes-fragments.mjs。Albireo は節の題を自由に書かず、種類を 4 つに決め、日英の両方を書く。
//
//   変更ごと：PR が releases/unreleased/<名前>.json を 1 つ足す
//     { "kind": "better", "items": [{ "ja": "…。", "en": "…" }] }   kind は notice・new・better・fix、items は 1〜3
//     使う人に見えない変更は { "visible": false } だけ
//   版ごと：node scripts/release.mjs prepare が断片を集めて releases/<版>.json を作り、断片を消す
//     { "version", "date", "title": { "ja", "en" }, "sections": [{ "kind", "items" }] }（全部見えないなら { "version", "date", "visible": false }）
//
//   node scripts/release-notes.mjs body <版> [--signing <signing-mac.txt> | --mac <状態>]   Release の本文を標準出力へ
//   node scripts/release-notes.mjs bundle [--out <file>]                                  Release の添付 release-notes.json（全版。新しい順）
// （shebang は付けない。vitest が読み込むとき、変換後のコードの先頭に来ずに構文エラーになるため）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const RELEASES_DIR = 'releases';
export const UNRELEASED_DIR = 'releases/unreleased';
/** 並べる順（更新の前に → 新しくできること → よくなったこと → 直したこと） */
export const KINDS = ['notice', 'new', 'better', 'fix'];
export const FRAGMENT_NAME_RE = /^[a-z0-9][a-z0-9-]*\.json$/;
export const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
// 1 項目・題の長さ（字）。項目は 1 文（多くて 2 文）、題は Release の本文の 1 行目と設定の版の行に出る
export const ITEM_LIMIT = { ja: 90, en: 160 };
export const TITLE_LIMIT = { ja: 60, en: 100 };
const ITEMS_MAX = 3;
const KIND_LABEL = {
  ja: { notice: '更新の前に', new: '新しくできること', better: 'よくなったこと', fix: '直したこと' },
  en: { notice: 'Before you update', new: 'New', better: 'Improved', fix: 'Fixed' },
};

// ---------- 製品に入るパス（書き忘れの検査） ----------
const SHIPPING_ROOTS = ['src/', 'desktop/', 'build/', 'resources/'];
const SHIPPING_FILES = new Set([
  'package.json', 'package-lock.json', 'electron-builder.yml', 'electron.vite.config.ts',
  'scripts/release-config.cjs', 'scripts/after-pack.cjs',
]);
/** 配布物に入るか、その形を変えるファイルか。docs・tests・tools・.github・releases だけの変更では断片は要らない */
export function isShippingPath(file) {
  const rel = String(file).replace(/\\/g, '/').replace(/^\.\//, '');
  return SHIPPING_FILES.has(rel) || SHIPPING_ROOTS.some((root) => rel.startsWith(root));
}

/** package.json で「依存の欄」とみなす欄。これ以外（version・scripts・build など）が変わると製品の変更になる */
export const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides'];
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}
function withoutDependencyFields(text) {
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('not an object');
  const rest = { ...data };
  for (const field of DEPENDENCY_FIELDS) delete rest[field];
  return canonicalJson(rest);
}
/**
 * 変更が「依存の欄だけ」か（Pleiad と同じ）。package-lock.json は免除、package.json は依存の欄を除いた残りが base と head で同じときだけ免除する。
 * read(file, 'base' | 'head') は中身の文字列を返す（無い・読めないときは null か例外）。
 */
export function isDependencyOnlyChange(files, read) {
  const rel = (files ?? []).map((f) => String(f).replace(/\\/g, '/').replace(/^\.\//, ''));
  if (!rel.length) return false;
  return rel.every((file) => {
    if (file === 'package-lock.json') return true;
    if (file !== 'package.json') return false;
    try {
      const before = read(file, 'base');
      const after = read(file, 'head');
      if (typeof before !== 'string' || typeof after !== 'string') return false;
      return withoutDependencyFields(before) === withoutDependencyFields(after);
    } catch {
      return false;
    }
  });
}

// ---------- 文の検査 ----------
// 使う人が読む文に、コミットや開発の言葉が混ざっていないか（コミットの題をそのまま貼った、を止める）
const COMMIT_WORDS = [
  [/^\s*(?:feat|fix|chore|docs|refactor|test|perf|build|ci|style|revert)(?:\([^)]*\))?!?:/i, 'コミットの頭（feat: など）'],
  [/`/, 'バッククォート'],
  [/(?:^|[^\w/])(?:src|tests?|scripts|tools|desktop|resources|releases|docs)\/[\w.-]/, 'リポジトリのパス'],
  [/\.(?:tsx?|jsx?|mjs|cjs|json|css|html|md|ya?ml|py|sh|ps1)\b/i, 'ファイルの拡張子'],
  [/#\d+/, 'PR・Issue の番号'],
  [/\b(?:IPC|renderer|preload|lint|CI|e2e|vitest|refactor(?:ing)?|commit|PR)\b/i, '開発の言葉'],
  [/リファクタ|レンダラー|プリロード|コミット/, '開発の言葉'],
];
export function commitWordIssues(text) {
  return COMMIT_WORDS.filter(([re]) => re.test(text)).map(([, what]) => what);
}
/** 1 つの文（項目・題）の検査。where はエラーの文言に使う場所 */
function checkText(where, text, lang, { limit, period }) {
  const errors = [];
  if (typeof text !== 'string' || !text.trim()) return [`${where}.${lang}: 空でない文にする`];
  if (/[\r\n]/.test(text)) errors.push(`${where}.${lang}: 1 行にする`);
  if (text !== text.trim()) errors.push(`${where}.${lang}: 前後に空白を入れない`);
  const n = [...text].length;
  if (n > limit[lang]) errors.push(`${where}.${lang}: ${limit[lang]} 字以内にする（今 ${n} 字）`);
  if (lang === 'ja' && period && !text.endsWith('。')) errors.push(`${where}.ja: 「。」で終える`);
  if (lang === 'ja' && !period && text.endsWith('。')) errors.push(`${where}.ja: 題は「。」で終えない`);
  for (const what of commitWordIssues(text)) errors.push(`${where}.${lang}: ${what}を書かない（使う人の言葉で書く）: ${text}`);
  return errors;
}
function checkPair(where, pair, opts) {
  if (!pair || typeof pair !== 'object' || Array.isArray(pair)) return [`${where}: { "ja": "…", "en": "…" } にする`];
  const errors = [];
  const keys = Object.keys(pair);
  if (keys.some((k) => k !== 'ja' && k !== 'en')) errors.push(`${where}: ja と en だけにする`);
  for (const lang of ['ja', 'en']) errors.push(...checkText(where, pair[lang], lang, opts));
  return errors;
}
function checkItems(where, items) {
  if (!Array.isArray(items) || items.length < 1 || items.length > ITEMS_MAX) return [`${where}.items: 1〜${ITEMS_MAX} 項目にする`];
  return items.flatMap((item, i) => checkPair(`${where}.items[${i}]`, item, { limit: ITEM_LIMIT, period: true }));
}
function parseObject(file, text) {
  let data;
  try { data = JSON.parse(text); } catch (e) { return { errors: [`${file}: JSON として読めない: ${e.message}`] }; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { errors: [`${file}: オブジェクトにする`] };
  return { data, errors: [] };
}

/** 断片 1 件の検査。file はエラーの文言に使う名前 */
export function validateFragment(file, text) {
  const errors = [];
  if (!FRAGMENT_NAME_RE.test(path.posix.basename(file))) errors.push(`${file}: ファイル名は英小文字・数字・ハイフンの <名前>.json にする`);
  const { data, errors: parseErrors } = parseObject(file, text);
  if (!data) return [...errors, ...parseErrors];
  const keys = Object.keys(data);
  if (data.visible === false) {
    if (keys.length !== 1) errors.push(`${file}: visible:false の断片は visible だけにする（使う人向けの文は書かない）`);
    return errors;
  }
  if (keys.length !== 2 || keys.some((k) => k !== 'kind' && k !== 'items')) errors.push(`${file}: kind と items の 2 つだけにする（見えない変更なら { "visible": false }）`);
  if (!KINDS.includes(data.kind)) errors.push(`${file}: kind は ${KINDS.join('・')} のどれかにする`);
  errors.push(...checkItems(file, data.items));
  return errors;
}

/** 版の原稿 1 件（releases/<版>.json）の検査 */
export function validateRelease(file, text) {
  const { data, errors } = parseObject(file, text);
  if (!data) return errors;
  const base = path.posix.basename(file);
  if (typeof data.version !== 'string' || !VERSION_RE.test(data.version)) errors.push(`${file}: version は X.Y.Z にする`);
  else if (base !== `${data.version}.json`) errors.push(`${file}: ファイル名を ${data.version}.json にする`);
  if (typeof data.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data.date)) errors.push(`${file}: date は YYYY-MM-DD にする`);
  const keys = Object.keys(data);
  if (data.visible === false) {
    if (keys.some((k) => !['version', 'date', 'visible'].includes(k))) errors.push(`${file}: visible:false の版は version・date・visible だけにする`);
    return errors;
  }
  if (keys.some((k) => !['version', 'date', 'title', 'sections'].includes(k))) errors.push(`${file}: version・date・title・sections だけにする`);
  errors.push(...checkPair(`${file}: title`, data.title, { limit: TITLE_LIMIT, period: false }));
  if (!Array.isArray(data.sections) || !data.sections.length) return [...errors, `${file}: sections を 1 つ以上にする（見えない版なら visible:false）`];
  const seen = [];
  for (const [i, s] of data.sections.entries()) {
    const where = `${file}: sections[${i}]`;
    if (!s || typeof s !== 'object' || !KINDS.includes(s.kind)) { errors.push(`${where}.kind は ${KINDS.join('・')} のどれかにする`); continue; }
    if (seen.includes(s.kind)) errors.push(`${where}: ${s.kind} は 1 つにまとめる`);
    else if (seen.some((k) => KINDS.indexOf(k) > KINDS.indexOf(s.kind))) errors.push(`${where}: 種類は ${KINDS.join(' → ')} の順に並べる`);
    seen.push(s.kind);
    if (!Array.isArray(s.items) || !s.items.length) errors.push(`${where}.items: 1 項目以上にする`);
    else errors.push(...s.items.flatMap((item, j) => checkPair(`${where}.items[${j}]`, item, { limit: ITEM_LIMIT, period: true })));
  }
  return errors;
}

// ---------- 読む ----------
function listJson(root, rel) {
  const dir = path.join(root, ...rel.split('/'));
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort((a, b) => a.localeCompare(b, 'en'));
}
/** releases/unreleased の断片を全部読む。*.json 以外のファイルは置かない（集約は *.json だけを読むので、置いても載らない） */
export function readFragments(root = ROOT) {
  const errors = [];
  const fragments = [];
  for (const name of listJson(root, UNRELEASED_DIR)) {
    const rel = `${UNRELEASED_DIR}/${name}`;
    if (!name.endsWith('.json')) { errors.push(`${rel}: 断片は *.json だけにする`); continue; }
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    const errs = validateFragment(rel, text);
    errors.push(...errs);
    if (!errs.length) fragments.push({ file: rel, ...JSON.parse(text) });
  }
  return { fragments, errors };
}
/** releases/<版>.json を全部読む（新しい順） */
export function readReleases(root = ROOT) {
  const errors = [];
  const releases = [];
  for (const name of listJson(root, RELEASES_DIR)) {
    if (!name.endsWith('.json')) continue;
    const rel = `${RELEASES_DIR}/${name}`;
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    const errs = validateRelease(rel, text);
    errors.push(...errs);
    if (!errs.length) releases.push(JSON.parse(text));
  }
  releases.sort((a, b) => compareVersions(b.version, a.version));
  return { releases, errors };
}

/** a が b より新しければ正（X.Y.Z。- の付いた先行版は同じ X.Y.Z の正式版より古い） */
export function compareVersions(a, b) {
  const p = (v) => { const [core, pre = null] = String(v).split(/-(.*)/s); return { n: core.split('.').map(Number), pre }; };
  const x = p(a), y = p(b);
  for (let i = 0; i < 3; i++) if ((x.n[i] || 0) !== (y.n[i] || 0)) return (x.n[i] || 0) - (y.n[i] || 0);
  if (x.pre === y.pre) return 0;
  if (x.pre === null) return 1;
  if (y.pre === null) return -1;
  return x.pre < y.pre ? -1 : 1;
}

// ---------- 集める ----------
/**
 * 断片を種類ごとにまとめ、版の原稿にする。見える項目が無ければ visible:false（題は prepare が求める）
 * @param {{ version: string, date: string, fragments: any[], title?: { ja: string, en: string } | null }} o
 */
export function aggregate({ version, date, fragments, title = null }) {
  const byKind = new Map(KINDS.map((k) => [k, []]));
  const seen = new Set();
  for (const f of fragments ?? []) {
    if (f.visible === false) continue;
    for (const item of f.items) {
      const key = `${item.ja}\n${item.en}`;
      if (seen.has(key)) continue;
      seen.add(key);
      byKind.get(f.kind).push({ ja: item.ja, en: item.en });
    }
  }
  const sections = KINDS.filter((k) => byKind.get(k).length).map((k) => ({ kind: k, items: byKind.get(k) }));
  if (!sections.length) return { version, date, visible: false };
  return { version, date, title, sections };
}
/** 集めた項目を、題を書く人が読む形にする（release.mjs prepare --dry-run が出す） */
export function describeSections(sections) {
  return (sections ?? []).flatMap((s) => [`[${KIND_LABEL.ja[s.kind]}]`, ...s.items.map((i) => `  - ${i.ja}\n    ${i.en}`)]).join('\n');
}
/** 原稿を書く形（2 つ字下げ・末尾の改行） */
export const releaseJson = (release) => `${JSON.stringify(release, null, 2)}\n`;

// ---------- GitHub の Release ----------
/** release.yml の package-mac が書く signing-mac.txt（mac_signed=・mac_notarized=）から Mac の状態を読む */
export function macState(signingText) {
  if (signingText == null) return 'building';
  const v = (k) => (new RegExp(`^${k}=(\\w+)`, 'm').exec(signingText) ?? [])[1];
  if (v('mac_signed') !== 'true') return 'unsigned';
  return v('mac_notarized') === 'true' ? 'notarized' : 'signed';
}
export const MAC_STATES = ['building', 'none', 'unsigned', 'signed', 'notarized'];
const MAC_TEXT = {
  building: 'macOS は組み立て中（できしだい、このリリースに足します）',
  none: 'macOS 版はありません',
  unsigned: 'macOS は署名なし（自動では入れ替わりません。下の dmg を入れ直してください）',
  signed: 'macOS は署名あり・公証なし',
  notarized: 'macOS は署名あり・公証あり',
};
/** Release の本文。日本語の節 → English の節 → 署名の 1 行。題は 1 行目（Release の名前は「Albireo <版>」のまま） */
export function releaseBody(release, { mac = 'building' } = {}) {
  if (!MAC_STATES.includes(mac)) throw new Error(`Mac の状態が分かりません: ${mac}（${MAC_STATES.join('・')}）`);
  const sign = `署名：Windows は署名なし · ${MAC_TEXT[mac]}`;
  const part = (lang) => {
    if (release.visible === false) {
      return lang === 'ja' ? '内部の改善だけで、使い方は変わりません。' : 'Internal improvements only. Nothing changes in how you use Albireo.';
    }
    const lines = [release.title[lang]];
    for (const s of release.sections) lines.push('', `### ${KIND_LABEL[lang][s.kind]}`, ...s.items.map((i) => `- ${i[lang]}`));
    return lines.join('\n');
  };
  return `${part('ja')}\n\n---\n\n${part('en')}\n\n---\n\n${sign}\n`;
}
/** Release の添付 release-notes.json：全版の原稿（新しい順）。アプリは新しい版の分をここから読む */
export const bundleJson = (releases) => `${JSON.stringify([...releases].sort((a, b) => compareVersions(b.version, a.version)), null, 2)}\n`;

// ---------- 道具として ----------
const USAGE = '使い方: node scripts/release-notes.mjs body <版> [--signing <signing-mac.txt> | --mac <状態>] | bundle [--out <file>]';
/**
 * @param {string[]} [argv]
 * @param {{ root?: string, out?: (s: string) => unknown }} [o]
 */
export function cli(argv = process.argv.slice(2), { root = ROOT, out = (s) => process.stdout.write(s) } = {}) {
  const [cmd, ...rest] = argv;
  const opt = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };
  const { releases, errors } = readReleases(root);
  if (errors.length) throw new Error(`releases/ の原稿に直す所があります:\n${errors.map((e) => `- ${e}`).join('\n')}`);
  if (cmd === 'body') {
    const version = String(rest[0] ?? '').replace(/^v/, '');
    if (!VERSION_RE.test(version)) throw new Error(USAGE);
    const release = releases.find((r) => r.version === version);
    if (!release) throw new Error(`releases/${version}.json がありません`);
    const signing = opt('--signing');
    const mac = opt('--mac') ?? macState(signing ? fs.readFileSync(signing, 'utf8') : null);
    out(releaseBody(release, { mac }));
    return;
  }
  if (cmd === 'bundle') {
    const text = bundleJson(releases);
    const file = opt('--out');
    if (file) fs.writeFileSync(file, text); else out(text);
    return;
  }
  throw new Error(USAGE);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    cli();
  } catch (e) {
    console.error(`release-notes: ${e.message}`);
    process.exit(1);
  }
}
