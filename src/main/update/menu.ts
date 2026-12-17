// トレイ（通知領域）のメニューの先頭に出す更新の行。モックの trayTop と同じ：
// 準備できた → 再起動して更新／作業の終わりを待つ → 作業のあとで再起動（チェック付き）／失敗 → 更新を再試行／
// ダウンロードのページ（署名のない Mac）で新しい版がある → ダウンロード。それ以外（最新・ダウンロード中）は出さない。
import type { UpdateState } from '@shared/update';

export type UpdateMenuAction = 'install' | 'cancel' | 'retry' | 'open';

export interface UpdateMenuRow {
  action: UpdateMenuAction;
  label: string;
  checked?: boolean;
}

/** 本体（main）の言葉。日本語が正本。画面の foundation/i18n.js の update.* と同じ文言 */
export const UPDATE_LABELS = {
  ja: {
    restart: '再起動して更新',
    after: '作業のあとで再起動',
    retry: '更新を再試行',
    download: 'ダウンロード',
  },
  en: {
    restart: 'Restart to update',
    after: 'Restart after work',
    retry: 'Retry update',
    download: 'Download',
  },
} as const;

export type UpdateLabelKey = keyof typeof UPDATE_LABELS.ja;

export function updateMenuRows(state: UpdateState, t: (k: UpdateLabelKey) => string): UpdateMenuRow[] {
  if (!state.enabled) return [];
  if (state.mode === 'page') {
    if (state.phase === 'available') return [{ action: 'open', label: t('download') }];
    return [];
  }
  if (state.restarting) return [];
  if (state.waiting) return [{ action: 'cancel', label: t('after'), checked: true }];
  if (state.phase === 'ready') return [{ action: 'install', label: t('restart') }];
  if (state.phase === 'error') return [{ action: 'retry', label: t('retry') }];
  return [];
}
