// electron-builder.yml の afterPack。作った展開先（win-unpacked / mac の Albireo.app）を確かめる：
//   - 実行に要るネイティブ（koffi・sherpa-onnx・agent-browser）が入っていること
//   - 入ってはいけない他 OS・別の arch の分が入っていないこと（消す）
// 足りなければ、入れられる exe・dmg を作らずにここで止める（入れてから「動かない」と分かるのを避ける）。
const fs = require('node:fs');
const path = require('node:path');

// builder-util の Arch：0=ia32, 1=x64, 2=armv7l, 3=arm64
const ARCH_NAMES = { 0: 'ia32', 1: 'x64', 2: 'armv7l', 3: 'arm64' };

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

module.exports = async function afterPack(context) {
  const platform = context.electronPlatformName;
  if (platform !== 'win32' && platform !== 'darwin') return;
  // 本体はアーカイブ内、外部から直接読むファイルはその隣にある
  const app =
    platform === 'darwin'
      ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources', 'app')
      : path.join(context.appOutDir, 'resources', 'app');
  const files = new Set(require('@electron/asar').listPackage(app + '.asar').map((p) => p.split(path.sep).join('/')));
  const nm = path.join(app + '.asar.unpacked', 'node_modules');
  const contents = platform === 'darwin'
    ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents')
    : null;
  const archName = platform === 'win32' ? 'x64' : ARCH_NAMES[context.arch] || 'x64';
  // その OS・arch で使う agent-browser のファイル名（win32 は .exe）
  const browserFile = platform === 'win32' ? 'agent-browser-win32-x64.exe' : `agent-browser-darwin-${archName}`;
  const need = [
    ['out/main/index.js', path.join(app, 'out', 'main', 'index.js')],
    ['out/preload/index.js', path.join(app, 'out', 'preload', 'index.js')],
    ['out/renderer/main.html', path.join(app, 'out', 'renderer', 'main.html')],
    [`agent-browser (${platform === 'win32' ? 'win32-x64' : `darwin-${archName}`})`, path.join(nm, 'agent-browser', 'bin', browserFile)],
    // NOTICE が指す声の第三者の表示
    ['src/main/voice/LICENSE-speech.txt', path.join(app, 'src', 'main', 'voice', 'LICENSE-speech.txt')],
  ];
  // Mac は PC 操作の Swift ヘルパー（Contents/Helpers）とトレイのテンプレート画像も要る
  const helper = contents ? path.join(contents, 'Helpers', 'pleiad-computer-helper') : null;
  if (contents) {
    need.push(['Contents/Helpers/pleiad-computer-helper', helper]);
    need.push(['resources/tray/trayTemplate.png', path.join(app, 'resources', 'tray', 'trayTemplate.png')]);
  }
  const missing = need.filter(([, p]) => {
    if (p.startsWith(app + path.sep)) return !files.has('/' + path.relative(app, p).split(path.sep).join('/'));
    return !fs.existsSync(p);
  }).map(([n]) => n);
  // .node は koffi と sherpa-onnx のそれぞれが 1 つ以上要る
  const nodeFiles = fs.existsSync(nm) ? walk(nm).filter((p) => p.endsWith('.node')) : [];
  for (const dep of ['koffi', 'sherpa-onnx']) {
    if (!nodeFiles.some((p) => p.includes(dep))) missing.push(`${dep} の .node`);
  }
  if (missing.length) {
    const hint = helper && missing.includes('Contents/Helpers/pleiad-computer-helper')
      ? '（Mac で先に node scripts/build-computer-mac.cjs を流す）' : '';
    throw new Error(`afterPack: 展開先に足りないもの: ${missing.join(' / ')}${hint}`);
  }
  if (helper) fs.chmodSync(helper, 0o755);
  // ほかの OS・別の arch の agent-browser が残っていたら消す（files の除外の取りこぼし）
  const bin = path.join(nm, 'agent-browser', 'bin');
  for (const f of fs.readdirSync(bin)) {
    if (f === browserFile) continue;
    if (/^agent-browser-(darwin|win32|linux)/.test(f)) fs.rmSync(path.join(bin, f), { force: true });
  }
  // Mac は .node も別の OS・arch の分を消す（koffi と sherpa-onnx は optional のパッケージに分かれている）
  if (platform === 'darwin') {
    for (const p of nodeFiles) {
      const rel = path.relative(nm, p).split(path.sep).join('/');
      const m = rel.match(/^(?:@koromix\/koffi-|sherpa-onnx-)([a-z0-9]+)-([a-z0-9]+)\//);
      if (m && !(m[1] === 'darwin' && m[2] === archName)) fs.rmSync(p, { force: true });
    }
  }
  console.log(`  • afterPack: ok（${platform}-${archName}・.node ${nodeFiles.length} 個）`);
};
