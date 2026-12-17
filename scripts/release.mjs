// 版を上げる道具（パッチだけ上げる）。手本は Pleiad の scripts/release-bump.mjs を小さくしたもの。
// `node scripts/release.mjs` で実行する（shebang は付けない。vitest が読み込むとき、変換後のコードの先頭に来ずに構文エラーになるため）。
//   node scripts/release.mjs            版を 1 つ上げ、package.json と package-lock.json を書き換えてコミットし、v<版> のタグを打つ
//   node scripts/release.mjs --dry-run  何をするかだけ出す（ファイルも git も変えない）
//   node scripts/release.mjs --push     コミットとタグの後に、今の枝とタグを origin へ送る（送ると Release のワークフローが走る）
// 送るかどうかは人の指示で決める。既定では送らない。タグを送る前に push するかは --push を付けたときだけ。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function parseArgs(argv) {
  const opts = { dryRun: false, push: false };
  for (const a of argv) {
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--push') opts.push = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`知らない引数: ${a}（--dry-run・--push だけ）`);
  }
  return opts;
}

export function bumpPatch(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m) throw new Error(`版が X.Y.Z の形ではありません: ${JSON.stringify(version)}`);
  return `${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 書き換えるのは版の行だけ。改行（LF / CRLF）と他の行はそのまま残す
export function bumpPackageJson(text, oldVersion, newVersion) {
  const re = new RegExp(`("version":\\s*")${escapeRe(oldVersion)}(")`);
  if (!re.test(text)) throw new Error(`package.json に "version": "${oldVersion}" が見つかりません`);
  const out = text.replace(re, `$1${newVersion}$2`);
  if (JSON.parse(out).version !== newVersion) throw new Error('package.json の版を書き換えられませんでした');
  return out;
}

export function bumpPackageLock(text, oldVersion, newVersion) {
  const reRoot = new RegExp(`("version":\\s*")${escapeRe(oldVersion)}(")`);
  if (!reRoot.test(text)) throw new Error(`package-lock.json に "version": "${oldVersion}" が見つかりません`);
  let out = text.replace(reRoot, `$1${newVersion}$2`);
  const rePkg = new RegExp(`("packages":\\s*\\{\\s*"":\\s*\\{\\s*"name":\\s*"albireo",\\s*"version":\\s*")${escapeRe(oldVersion)}(")`);
  if (!rePkg.test(out)) throw new Error(`package-lock.json の packages[""] に "version": "${oldVersion}" が見つかりません`);
  out = out.replace(rePkg, `$1${newVersion}$2`);
  const parsed = JSON.parse(out);
  if (parsed.version !== newVersion || parsed.packages[''].version !== newVersion) {
    throw new Error('package-lock.json の版を書き換えられませんでした');
  }
  return out;
}

export function main(argv = process.argv.slice(2), root = ROOT) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log('使い方: node scripts/release.mjs [--dry-run] [--push]');
    return;
  }
  const runGit = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const branch = runGit(['rev-parse', '--abbrev-ref', 'HEAD']);
  // 版を上げるのは main の枝だけ。--dry-run なら他の枝でも中身だけ見せる
  if (branch !== 'main' && !opts.dryRun) throw new Error(`main の枝で実行してください（今: ${branch}）`);
  const dirty = runGit(['status', '--porcelain', '--untracked-files=no']);
  if (dirty) throw new Error(`変更が残っています。コミットか stash をしてから実行してください:\n${dirty}`);

  const pkgPath = path.join(root, 'package.json');
  const lockPath = path.join(root, 'package-lock.json');
  const pkgText = fs.readFileSync(pkgPath, 'utf8');
  const lockText = fs.readFileSync(lockPath, 'utf8');
  const oldVersion = JSON.parse(pkgText).version;
  const newVersion = bumpPatch(oldVersion);
  const tag = `v${newVersion}`;
  let tagExists = false;
  try {
    runGit(['rev-parse', '-q', '--verify', `refs/tags/${tag}`]);
    tagExists = true;
  } catch {
    // 無ければそのまま
  }
  if (tagExists) throw new Error(`タグ ${tag} は既にあります`);

  const nextPkg = bumpPackageJson(pkgText, oldVersion, newVersion);
  const nextLock = bumpPackageLock(lockText, oldVersion, newVersion);
  const message = `R: 版を ${newVersion} にする`;
  console.log(`${oldVersion} → ${newVersion}（タグ ${tag}・コミット「${message}」）`);
  if (opts.dryRun) {
    console.log('--dry-run: ファイルも git も変えていません');
    return { oldVersion, newVersion, tag, dryRun: true };
  }
  fs.writeFileSync(pkgPath, nextPkg);
  fs.writeFileSync(lockPath, nextLock);
  runGit(['add', 'package.json', 'package-lock.json']);
  runGit(['commit', '-m', message]);
  runGit(['tag', '-a', tag, '-m', `Albireo ${newVersion}`]);
  console.log(`コミットとタグ ${tag} を作りました`);
  if (opts.push) {
    runGit(['push', '--atomic', 'origin', 'HEAD', `refs/tags/${tag}`]);
    console.log(`origin へ送りました（Release のワークフローが走ります）`);
  } else {
    console.log(`送るときは: git push --atomic origin HEAD refs/tags/${tag}（または --push を付けて実行）`);
  }
  return { oldVersion, newVersion, tag, dryRun: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (e) {
    console.error(`release: ${e.message}`);
    process.exit(1);
  }
}
