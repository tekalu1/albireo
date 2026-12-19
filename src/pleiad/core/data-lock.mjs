// Albireo: Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0）の core/data-lock.mjs の代わり。
// Pleiad の写しの paths.cjs が settleDataDir の既定の probe としてだけ読む。Albireo は Pleiad のデータ置き場の移行を行わず、
// legacy-names.mjs から legacyDataRefs だけを使うので、SQLite の移行判定（db.mjs・test-guard.mjs への依存）は持たない。
export function dataDirBusy() {
  return false;
}
