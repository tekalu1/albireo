// electron-builder.yml の afterPack。作った展開先（win-unpacked）を確かめる：
//   - 実行に要るネイティブ（koffi・sherpa-onnx・agent-browser）が入っていること
//   - 入ってはいけない他 OS の分が入っていないこと
// 足りなければ、入れられる exe を作らずにここで止める（入れてから「動かない」と分かるのを避ける）。
const fs = require('node:fs');
const path = require('node:path');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const app = path.join(context.appOutDir, 'resources', 'app');
  const nm = path.join(app, 'node_modules');
  const need = [
    ['out/main/index.js', path.join(app, 'out', 'main', 'index.js')],
    ['out/preload/index.js', path.join(app, 'out', 'preload', 'index.js')],
    ['out/renderer/main.html', path.join(app, 'out', 'renderer', 'main.html')],
    ['agent-browser (win32-x64)', path.join(nm, 'agent-browser', 'bin', 'agent-browser-win32-x64.exe')],
    // NOTICE が指す声の第三者の表示
    ['src/main/voice/LICENSE-speech.txt', path.join(app, 'src', 'main', 'voice', 'LICENSE-speech.txt')],
  ];
  const missing = need.filter(([, p]) => !fs.existsSync(p)).map(([n]) => n);
  // .node は koffi と sherpa-onnx のそれぞれが 1 つ以上要る
  const nodeFiles = fs.existsSync(nm) ? walk(nm).filter((p) => p.endsWith('.node')) : [];
  for (const dep of ['koffi', 'sherpa-onnx']) {
    if (!nodeFiles.some((p) => p.includes(dep))) missing.push(`${dep} の .node`);
  }
  if (missing.length) throw new Error(`afterPack: 展開先に足りないもの: ${missing.join(' / ')}`);
  // ほかの OS の agent-browser が残っていたら消す（files の除外の取りこぼし）
  const bin = path.join(nm, 'agent-browser', 'bin');
  for (const f of fs.readdirSync(bin)) {
    if (/^agent-browser-(darwin|linux)/.test(f)) fs.rmSync(path.join(bin, f), { force: true });
  }
  console.log(`  • afterPack: ok（.node ${nodeFiles.length} 個）`);
};
