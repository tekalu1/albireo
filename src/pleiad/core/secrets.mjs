// Albireo: Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0）の core/secrets.mjs（97308092b）の代わり。
// サイトの書き方をそろえる normalizeSite と、origin がサイトに合うかの siteMatches だけを、中身を変えずに写した（保存は src/main/store/secrets.ts）。

/** サイトの書き方（https://example.com/login・example.com・*.example.com）をホストにする。読めなければ null */
export function normalizeSite(value) {
  let s = String(value ?? '').trim().toLowerCase();
  if (!s) return null;
  if (s.startsWith('*.')) s = s.slice(2);
  try { if (/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = new URL(s).hostname; } catch { return null; }
  s = s.replace(/\/.*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(s) && s.length <= 253 ? s : null;
}

/** origin（https://www.example.com）が、登録したサイト（example.com）に合うか。https で、ホストが同じかそのサブドメイン */
export function siteMatches(sites, origin) {
  let url;
  try { url = new URL(origin); } catch { return null; }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.toLowerCase();
  return (sites ?? []).find(site => host === site || host.endsWith('.' + site)) ?? null;
}
