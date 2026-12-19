// 配布まわりの小さな判定（electron を読み込まないので単体で試験できる）。

/** codesign -dv の出力が Developer ID Application で署名されているか（署名のない Mac は自動更新できない） */
export function isDeveloperIdSigned(codesignOutput: string): boolean {
  return /Authority=Developer ID Application/.test(codesignOutput);
}

/** electron-builder が作る app-update.yml（github の publish 設定）から owner と repo を読む */
export function parsePublish(text: string): { owner: string; repo: string } | null {
  const o = /^owner:\s*['"]?([^'"\s#]+)/m.exec(text);
  const r = /^repo:\s*['"]?([^'"\s#]+)/m.exec(text);
  if (!o || !r) return null;
  return { owner: o[1], repo: r[1] };
}

/** ダウンロードのページ（ブラウザーで開く） */
export const releasesPageUrl = (owner: string, repo: string): string => `https://github.com/${owner}/${repo}/releases/latest`;
/** その版の Release のページ（リリースノートを Web で読む）。版が無ければ Release の一覧 */
export const releaseTagPageUrl = (owner: string, repo: string, version: string | null): string =>
  version ? `https://github.com/${owner}/${repo}/releases/tag/v${version.replace(/^v/i, '')}` : `https://github.com/${owner}/${repo}/releases`;
/** その版の Release の添付 release-notes.json（全版のリリースノート） */
export const releaseNotesAssetUrl = (owner: string, repo: string, version: string): string =>
  `https://github.com/${owner}/${repo}/releases/download/v${version.replace(/^v/i, '')}/release-notes.json`;
/** 最新のリリースを聞く先（GitHub API） */
export const latestReleaseApiUrl = (owner: string, repo: string): string => `https://api.github.com/repos/${owner}/${repo}/releases/latest`;
