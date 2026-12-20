// 主の窓の下書き（コメント・書き込み）を main へ写すタイミング。変更をまとめて送り、失敗したら少し置いてやり直す。

/** 変更をまとめてから写すまでの間隔（ms） */
const SYNC_DEBOUNCE_MS = 150;
/** 写せなかったときにやり直す最初の間隔（ms）と、その上限 */
const SYNC_RETRY_MS = 1_000;
const SYNC_RETRY_MAX_MS = 5_000;

export function createDraftSync(publish: () => Promise<void>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = false;
  let retry = SYNC_RETRY_MS;

  const schedule = (delay = SYNC_DEBOUNCE_MS) => {
    if (!active) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void publish().then(
        () => { retry = SYNC_RETRY_MS; },
        (error) => {
          // 写せなかった下書きを黙って捨てない。次の変更を待たずにやり直す
          console.warn('[notes] could not sync the draft:', error);
          const wait = retry;
          retry = Math.min(retry * 2, SYNC_RETRY_MAX_MS);
          schedule(wait);
        },
      );
    }, delay);
  };

  return {
    start() { active = true; schedule(); },
    stop() { active = false; clearTimeout(timer); timer = undefined; },
    schedule,
  };
}
