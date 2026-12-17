// electron-builder に渡す設定。electron-builder.yml をそのまま読み、publish の owner/repo だけを差し替える。
// 手本は Pleiad の electron-builder.release.cjs。環境変数 ALBIREO_RELEASE_REPOSITORY（owner/repo）が無ければ tekalu1/albireo。
// 値は配布物の resources/app-update.yml に焼き込まれ、アプリが新しい版を確かめる先になる。
//   electron-builder --config scripts/release-config.cjs ...
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const root = path.join(__dirname, '..');
const repository = (process.env.ALBIREO_RELEASE_REPOSITORY || 'tekalu1/albireo').trim();
if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
  throw new Error(`ALBIREO_RELEASE_REPOSITORY は owner/repo の形にしてください（今: ${JSON.stringify(repository)}）`);
}
const [owner, repo] = repository.split('/');
const config = yaml.load(fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8'));
module.exports = {
  ...config,
  publish: [{ provider: 'github', owner, repo }],
};
