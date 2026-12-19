// 新しい版のリリースノート（Release の添付 release-notes.json）を、画面に渡す形にそろえる。electron を読み込まないので単体で試験できる。
// 添付は全版の原稿（新しい順。scripts/release-notes.mjs bundle）。今の版より新しく、見つかった版までの版だけを残す。
// ネットから来たものなので、形の合わない版・項目は捨てる（文字は画面が esc して出す）。
import type { Release, ReleaseKind } from '@shared/update';
import { compareVersions, displayVersion } from './version';

const KINDS: ReleaseKind[] = ['notice', 'new', 'better', 'fix'];
/** 1 項目・題の長さの上限（原稿の lint より広く取る。崩れた添付で画面が埋まらないように切るだけ） */
const TEXT_MAX = 400;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

function pair(v: unknown): { ja: string; en: string } | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.ja !== 'string' || !o.ja.trim()) return null;
  const ja = o.ja.slice(0, TEXT_MAX);
  const en = typeof o.en === 'string' && o.en.trim() ? o.en.slice(0, TEXT_MAX) : ja;
  return { ja, en };
}

/** 1 版の原稿。形が合わなければ null */
export function sanitizeRelease(v: unknown): Release | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.version !== 'string' || !VERSION.test(o.version)) return null;
  const date = typeof o.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.date) ? o.date : '';
  if (o.visible === false) return { version: o.version, date, visible: false };
  const title = pair(o.title);
  const sections = (Array.isArray(o.sections) ? o.sections : [])
    .map((s) => {
      const kind = (s as { kind?: unknown })?.kind as ReleaseKind;
      const items = (Array.isArray((s as { items?: unknown })?.items) ? (s as { items: unknown[] }).items : []).map(pair).filter((x): x is { ja: string; en: string } => !!x);
      return KINDS.includes(kind) && items.length ? { kind, items } : null;
    })
    .filter((s): s is NonNullable<typeof s> => !!s)
    .sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
  if (!title || !sections.length) return { version: o.version, date, visible: false };
  return { version: o.version, date, title, sections };
}

/**
 * 添付の中身から、current より新しく version までの版（新しい順）を取り出す。
 * 形が配列でない・見つかった版の原稿が無い（添付が古い・壊れている）ときは null（画面は「ページで見る」）。
 */
export function notesBetween(json: unknown, current: string, version: string): Release[] | null {
  if (!Array.isArray(json)) return null;
  const all = json.map(sanitizeRelease).filter((r): r is Release => !!r);
  const newer = (a: string, b: string) => (compareVersions(a, b) ?? 0) > 0;
  const list = all.filter((r) => newer(r.version, current) && !newer(r.version, version));
  if (!list.some((r) => r.version === displayVersion(version))) return null;
  const seen = new Set<string>();
  return list
    .filter((r) => (seen.has(r.version) ? false : (seen.add(r.version), true)))
    .sort((a, b) => compareVersions(b.version, a.version) ?? 0);
}
