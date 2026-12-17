// Albireo: Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0）の core/execution-limits.mjs の代わり。
// 写した部品が使う上限は、Albireo の台帳（src/shared/execution-limits.ts）から読む。
// DEBOUNCE_MS・MAX_TRACKED・MAX_WATCHED_DIRS は Pleiad では core/page-watch.mjs の中の定数（同じ名前と値で台帳に置いた）。
export { DEBOUNCE_MS, JOB_TIMEOUT_MS, MAX_TRACKED, MAX_WATCHED_DIRS } from '../../shared/execution-limits';
