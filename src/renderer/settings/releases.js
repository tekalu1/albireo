// リリースノート（releases/<版>.json を同梱したもの。新しい順）と、版の比べ・言葉の選び方。
// 設定のアップデートの画面（これまでのバージョン・更新した後の「変わったこと」）と、更新後の字幕の題が読む。
// まだ入っていない新しい版の分は同梱に無いので、本体が update:state の notes に載せる（src/main/update/notes.ts）。
const mods = import.meta.glob("../../../releases/*.json", { eager: true, import: "default" });

/** a が b より新しければ正（X.Y.Z だけを見る） */
export const cmpVer = (a, b) => {
  const x = String(a).split("-")[0].split(".").map(Number), y = String(b).split("-")[0].split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
};
export const RELEASES = Object.values(mods).filter((r) => r && typeof r.version === "string").sort((a, b) => cmpVer(b.version, a.version));
/** 並べる順（更新の前に → 新しくできること → よくなったこと → 直したこと） */
export const KINDS = ["notice", "new", "better", "fix"];
/** 今の言葉の文（英語が無ければ日本語） */
export const pick = (o, lang) => (o && (o[lang] || o.ja)) || "";
export const releaseOf = (v) => RELEASES.find((r) => r.version === v) || null;
/** from より新しく to までの同梱の版（新しい順） */
export const between = (from, to) => RELEASES.filter((r) => cmpVer(r.version, from) > 0 && cmpVer(r.version, to) <= 0);
/** 何版分かの項目を種類ごとにまとめる（種類の中は新しい版から）。visible:false の版は数に入れるが項目は無い */
export function merge(list) {
  const out = Object.fromEntries(KINDS.map((k) => [k, []]));
  for (const r of list) for (const s of r.sections || []) if (out[s.kind]) out[s.kind].push(...s.items);
  return KINDS.filter((k) => out[k].length).map((k) => ({ kind: k, items: out[k] }));
}
