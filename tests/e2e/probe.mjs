// 探り用：入れた exe（か開発のビルド）を起動して、出た窓と画面を撮る。使い方：node tests/e2e/probe.mjs [exe のパス]
import { join } from 'node:path';
import { cleanDir, launch, sleep, ROOT } from './lib.mjs';

const exe = process.argv[2];
const user = join(ROOT, 'temporary', 'probe-user');
cleanDir(user);
const app = await launch({ exe, userData: user });
await sleep(6000);
for (const p of app.windows()) {
  console.log(p.url());
  const name = p.url().replace(/^.*[\\/]/, '').replace(/\?.*$/, '').replace('.html', '');
  await p.screenshot({ path: join(ROOT, 'temporary', `probe-${name}.png`) }).catch((e) => console.log('shot NG', String(e).slice(0, 120)));
}
await app.close();
