// e2e 0: インストーラー（NSIS）を別の場所へ静かに入れて、Albireo.exe が置かれることを確かめる。
//   node tests/e2e/flow-install.mjs <インストーラーの exe> <入れる先のフォルダー>
// 入れる先は空にしてから入れる。終わったら Albireo.exe の場所を書く（run-all が他の flow へ渡す）。
import { spawn } from 'node:child_process';
import { existsSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Flow, writeJson, ROOT } from './lib.mjs';

const installer = resolve(process.argv[2] ?? join(ROOT, 'release', 'Albireo-0.1.0-win-x64.exe'));
const dir = resolve(process.argv[3] ?? join(ROOT, 'temporary', 'e2e-installed'));
const f = new Flow('install', 'インストーラーで別のフォルダーへ静かに入れる', join(ROOT, 'docs', 'shots', 'G'));

await f.step('インストーラーがある', async () => {
  if (!existsSync(installer)) throw new Error(`無い: ${installer}（npm run dist:win）`);
  return `${(statSync(installer).size / 1048576).toFixed(0)}MB`;
});
await f.step('入れる先を空にする', async () => { rmSync(dir, { recursive: true, force: true }); });
await f.step('静かに入れる（/S /currentuser /D=…）が 180 秒以内に終わる', async () => {
  const t0 = Date.now();
  const code = await new Promise((res, rej) => {
    const p = spawn(installer, ['/S', '/currentuser', `/D=${dir}`], { stdio: 'ignore', windowsHide: true });
    const timer = setTimeout(() => { p.kill(); rej(new Error('180 秒で終わらない')); }, 180_000);
    p.on('exit', (c) => { clearTimeout(timer); res(c); });
    p.on('error', rej);
  });
  if (code !== 0) throw new Error(`終了コード ${code}`);
  return `${((Date.now() - t0) / 1000).toFixed(0)} 秒`;
});
await f.step('Albireo.exe とアンインストーラーが入っている', async () => {
  if (!existsSync(join(dir, 'Albireo.exe'))) throw new Error('Albireo.exe が無い');
  if (!existsSync(join(dir, 'Uninstall Albireo.exe'))) throw new Error('アンインストーラーが無い');
  return join(dir, 'Albireo.exe');
});
writeJson(join(ROOT, 'docs', 'verify', 'results', 'install.json'), f.toJSON());
console.log(f.ok ? 'PASS install' : 'FAIL install');
process.exit(f.ok ? 0 : 1);
