// 版を出す道具（既定はパッチ、--beta で先行版）。手本は Pleiad の scripts/release-bump.mjs を小さくしたもの。
// `node scripts/release.mjs <段>` で実行する（shebang は付けない。vitest が読み込むとき、変換後のコードの先頭に来ずに構文エラーになるため）。
//
// main は CI の check が通らないと入らない（リポジトリの ruleset）。GitHub の画面で入れるとコミッターに GitHub のプロフィール名が入るので、
// 画面では入れず、CI が通った release/<版> の head を main へ fast-forward で送る。流れは 2 段に分ける。
// CI を待つのは人（か依頼元）で、このスクリプトは待ち続けない。
//
//   node scripts/release.mjs prepare [--beta] [--title-ja <題> --title-en <題>] [--dry-run]
//     origin/main を含む今の HEAD から release/<版> の枝を作り（今の枝が release/<版> ならそのまま使う）、
//     package.json と package-lock.json の版を上げ、リリースノートの断片（releases/unreleased/*.json）を releases/<版>.json に集めて断片を消し、
//     コミットして枝を origin へ送って main への PR を作る（gh）。
//     見える項目があるときは題（日英）が要る。先に --dry-run で集まる項目を見て、題を決めてから流す（scripts/release-notes.mjs）。
//   node scripts/release.mjs publish [<版>] [--dry-run]
//     origin/release/<版> の head で CI の check が通ったことを 1 回だけ確かめ（終わっていなければ止まる）、
//     その head を main へ fast-forward で送り、注釈付きタグ v<版> を一緒に送る（git push --atomic。タグで Release のワークフローが走る）。
//     <版> を省くと、今の枝の名前（release/<版>）から取る。
//
// コミットの作者・コミッター・タグを打つ人は git の設定（user.name・user.email）になる。公開のリポジトリなので、GitHub の noreply のメールにしておく。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { aggregate, describeSections, readFragments, releaseJson, RELEASES_DIR, validateRelease } from './release-notes.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// main で必須にしている CI のジョブ（.github/workflows/ci.yml の jobs.check）
const CI_CHECK = 'check';
const USAGE = '使い方: node scripts/release.mjs prepare [--beta] [--title-ja <題> --title-en <題>] [--dry-run] | publish [<版>] [--dry-run]';

const RELEASE_VERSION = /^(\d+\.\d+)\.(\d+)(?:-beta\.([1-9]\d*))?$/;

export function parseArgs(argv) {
  const opts = { step: null, version: null, beta: false, dryRun: false, help: false, titleJa: null, titleEn: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--beta' && opts.step === 'prepare') opts.beta = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--title-ja' || a === '--title-en') {
      const v = argv[++i];
      if (opts.step !== 'prepare' || v === undefined) throw new Error(`${a} は prepare の後に「${a} <題>」で書く`);
      opts[a === '--title-ja' ? 'titleJa' : 'titleEn'] = v;
    } else if (a.startsWith('-')) throw new Error(`知らない引数: ${a}（--beta・--dry-run・--title-ja・--title-en だけ）`);
    else if (!opts.step) {
      if (a !== 'prepare' && a !== 'publish') throw new Error(`知らない段: ${a}（prepare か publish）`);
      opts.step = a;
    } else if (opts.step === 'publish' && !opts.version) {
      opts.version = a.replace(/^v/, '');
      if (!RELEASE_VERSION.test(opts.version)) throw new Error(`版は X.Y.Z または X.Y.Z-beta.N で指定してください: ${a}`);
    } else throw new Error(`知らない引数: ${a}`);
  }
  if (!opts.step && !opts.help) throw new Error(USAGE);
  return opts;
}

export function bumpPatch(version, beta = false) {
  const m = RELEASE_VERSION.exec(version);
  if (!m) throw new Error(`版は X.Y.Z または X.Y.Z-beta.N で指定してください: ${JSON.stringify(version)}`);
  const patch = m[3] ? Number(m[2]) : Number(m[2]) + 1;
  const base = m[1] + '.' + patch;
  return beta ? base + '-beta.' + (Number(m[3] ?? 0) + 1) : base;
}

export const releaseBranch = (version) => `release/${version}`;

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

/**
 * GitHub の check-runs（gh api …/commits/<sha>/check-runs の check_runs）から、必須の check の結果を読む。
 * 同じ名前が何度も走っていれば（PR と push、やり直し）最後に始まったものを見る。
 * 返り値: 'success'・'pending'（まだ終わっていない）・'missing'（まだ走っていない）・それ以外は失敗の結論（failure など）
 */
export function ciState(checkRuns, name = CI_CHECK) {
  const runs = (checkRuns ?? []).filter((r) => r?.name === name)
    .sort((a, b) => String(a.started_at ?? '').localeCompare(String(b.started_at ?? '')));
  const last = runs.at(-1);
  if (!last) return 'missing';
  if (last.status !== 'completed') return 'pending';
  return last.conclusion ?? 'pending';
}

function defaultRun(cmd, args, cwd) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** 手元の日付（YYYY-MM-DD）。版の原稿の date に書く */
export function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function main(argv = process.argv.slice(2), { root = ROOT, run = defaultRun, log = console.log, now = () => new Date() } = {}) {
  const opts = parseArgs(argv);
  if (opts.help) {
    log(USAGE);
    return;
  }
  const git = (...args) => run('git', args, root);
  const gh = (...args) => run('gh', args, root);
  const ok = (...args) => {
    try { git(...args); return true; } catch { return false; }
  };
  const remoteHas = (ref) => git('ls-remote', 'origin', ref) !== '';
  const tagFree = (tag) => {
    if (ok('rev-parse', '-q', '--verify', `refs/tags/${tag}`)) throw new Error(`タグ ${tag} は手元に既にあります`);
    if (remoteHas(`refs/tags/${tag}`)) throw new Error(`タグ ${tag} は origin に既にあります`);
  };
  git('fetch', '-q', 'origin');
  return opts.step === 'prepare' ? prepare() : publish();

  function prepare() {
    const dirty = git('status', '--porcelain', '--untracked-files=no');
    if (dirty) throw new Error(`変更が残っています。コミットか stash をしてから実行してください:\n${dirty}`);
    // main へ fast-forward で入れるので、今の HEAD が origin/main を含んでいること
    if (!ok('merge-base', '--is-ancestor', 'origin/main', 'HEAD')) {
      throw new Error('今の HEAD が origin/main を含んでいません。origin/main に載せ直してから実行してください');
    }
    const pkgPath = path.join(root, 'package.json');
    const lockPath = path.join(root, 'package-lock.json');
    const pkgText = fs.readFileSync(pkgPath, 'utf8');
    const lockText = fs.readFileSync(lockPath, 'utf8');
    const oldVersion = JSON.parse(pkgText).version;
    const mainVersion = JSON.parse(git('show', 'origin/main:package.json')).version;
    if (oldVersion !== mainVersion) throw new Error(`版がもう上がっています（main: ${mainVersion}・今: ${oldVersion}）`);
    const newVersion = bumpPatch(oldVersion, opts.beta);
    const tag = `v${newVersion}`;
    const branch = releaseBranch(newVersion);
    tagFree(tag);
    const current = git('rev-parse', '--abbrev-ref', 'HEAD');
    if (current !== branch) {
      if (ok('rev-parse', '-q', '--verify', `refs/heads/${branch}`)) throw new Error(`枝 ${branch} は手元に既にあります`);
      if (remoteHas(`refs/heads/${branch}`)) throw new Error(`枝 ${branch} は origin に既にあります`);
    }
    const message = `R: 版を ${newVersion} にする`;
    const commits = git('log', '--reverse', '--format=- %s', 'origin/main..HEAD');
    // リリースノート：断片を集めて releases/<版>.json にする（題は版を出す人が書く。断片には題を書かない）
    const notesFile = `${RELEASES_DIR}/${newVersion}.json`;
    if (fs.existsSync(path.join(root, notesFile))) throw new Error(`${notesFile} は既にあります`);
    const { fragments, errors } = readFragments(root);
    if (errors.length) throw new Error(`リリースノートの断片に直す所があります:\n${errors.map((e) => `- ${e}`).join('\n')}`);
    const title = opts.titleJa && opts.titleEn ? { ja: opts.titleJa, en: opts.titleEn } : null;
    const notes = aggregate({ version: newVersion, date: localDate(now()), fragments, title });
    log(`${oldVersion} → ${newVersion}（枝 ${branch}・コミット「${message}」・main への PR）`);
    log(notes.visible === false
      ? `リリースノート: 見える変更なし（断片 ${fragments.length} 件。${notesFile} は visible:false）`
      : `リリースノート（断片 ${fragments.length} 件 → ${notesFile}）:\n${describeSections(notes.sections)}`);
    if (opts.dryRun) {
      log('--dry-run: ファイルも git も変えていません');
      return { step: 'prepare', oldVersion, newVersion, branch, notes, dryRun: true };
    }
    if (notes.visible !== false && !title) {
      throw new Error('見える変更があるので、題が要ります。上の項目から 1 行の題を決め、--title-ja <題> --title-en <題> を付けて流し直してください');
    }
    const notesErrors = validateRelease(notesFile, releaseJson(notes));
    if (notesErrors.length) throw new Error(`リリースノートの原稿に直す所があります:\n${notesErrors.map((e) => `- ${e}`).join('\n')}`);
    const nextPkg = bumpPackageJson(pkgText, oldVersion, newVersion);
    const nextLock = bumpPackageLock(lockText, oldVersion, newVersion);
    if (current !== branch) git('switch', '-q', '-c', branch);
    fs.writeFileSync(pkgPath, nextPkg);
    fs.writeFileSync(lockPath, nextLock);
    fs.mkdirSync(path.join(root, RELEASES_DIR), { recursive: true });
    fs.writeFileSync(path.join(root, notesFile), releaseJson(notes));
    git('add', 'package.json', 'package-lock.json', notesFile);
    if (fragments.length) git('rm', '-q', '--', ...fragments.map((f) => f.file));
    git('commit', '-q', '-m', message);
    git('push', '-q', '-u', 'origin', branch);
    const body = [`${newVersion} を出す。`, '', commits ? `入るもの:\n${commits}\n- ${message}` : `- ${message}`, '',
      `リリースノート: ${notesFile}（${notes.visible === false ? '見える変更なし' : notes.title.ja}）`, '',
      `CI の ${CI_CHECK} が通ったら \`node scripts/release.mjs publish ${newVersion}\` で main へ fast-forward し、タグ ${tag} を打つ（画面では入れない）。`].join('\n');
    let pr = null;
    try {
      pr = gh('pr', 'create', '--base', 'main', '--head', branch, '--title', newVersion, '--body', body);
      log(`PR を作りました: ${pr}`);
    } catch (e) {
      log(`PR を作れませんでした（${String(e.message).split('\n')[0]}）。手で作ってください: gh pr create --base main --head ${branch}`);
    }
    log(`CI の ${CI_CHECK} が通ったら: node scripts/release.mjs publish ${newVersion}`);
    return { step: 'prepare', oldVersion, newVersion, branch, pr, notes, dryRun: false };
  }

  function publish() {
    let version = opts.version;
    if (!version) {
      const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
      version = branch.slice('release/'.length);
      if (!branch.startsWith('release/') || !RELEASE_VERSION.test(version)) throw new Error('版を指定してください（例: node scripts/release.mjs publish 0.1.3）。今の枝が release/<版> なら省けます');
    }
    const branch = releaseBranch(version);
    const tag = `v${version}`;
    if (!ok('rev-parse', '-q', '--verify', `refs/remotes/origin/${branch}`)) throw new Error(`origin に枝 ${branch} がありません`);
    const head = git('rev-parse', `refs/remotes/origin/${branch}`);
    const headVersion = JSON.parse(git('show', `${head}:package.json`)).version;
    if (headVersion !== version) throw new Error(`${branch} の package.json の版が ${headVersion} です（${version} のはず）`);
    if (!ok('merge-base', '--is-ancestor', 'origin/main', head)) {
      throw new Error(`main が ${branch} の外へ進んでいます。${branch} を origin/main に載せ直して送り、CI が通ってからやり直してください`);
    }
    tagFree(tag);
    const runs = JSON.parse(gh('api', `repos/{owner}/{repo}/commits/${head}/check-runs?per_page=100`)).check_runs;
    const state = ciState(runs);
    if (state === 'missing' || state === 'pending') {
      throw new Error(`${branch} の head（${head.slice(0, 7)}）の CI の ${CI_CHECK} がまだ終わっていません。通ってから実行し直してください`);
    }
    if (state !== 'success') throw new Error(`${branch} の head（${head.slice(0, 7)}）の CI の ${CI_CHECK} が通っていません（${state}）`);
    log(`${branch} の head ${head.slice(0, 7)}（CI ${CI_CHECK} は通過）を main へ fast-forward し、タグ ${tag} を打って送ります`);
    if (opts.dryRun) {
      log('--dry-run: git は変えていません');
      return { step: 'publish', version, head, tag, dryRun: true };
    }
    git('tag', '-a', tag, '-m', `Albireo ${version}`, head);
    try {
      // fast-forward でなければ（--force を付けないので）main は拒まれ、--atomic でタグも送られない
      git('push', '-q', '--atomic', 'origin', `${head}:refs/heads/main`, `refs/tags/${tag}`);
    } catch (e) {
      git('tag', '-d', tag);
      throw new Error(`main とタグを送れませんでした（どちらも送っていません）: ${String(e.message).split('\n')[0]}`);
    }
    log(`main を ${head.slice(0, 7)} にし、タグ ${tag} を送りました（Release のワークフローが走ります）`);
    return { step: 'publish', version, head, tag, dryRun: false };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (e) {
    console.error(`release: ${e.message}`);
    process.exit(1);
  }
}
