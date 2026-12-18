import type { DownloadProgress } from '@shared/onboarding';

type Start = (onProgress: (p: DownloadProgress) => void) => Promise<void>;
type Notify = (key: string, percent?: number) => void;

export const isModelMissing = (error: unknown, key: string) => error instanceof Error && error.message === key;

export function createVoiceRecovery(start: Start, notify: Notify) {
  let state: 'idle' | 'downloading' | 'failed' = 'idle';
  let failure: string | undefined;
  let percent = -1;

  function missing() {
    if (state === 'downloading') {
      notify('voice.models.downloading', percent >= 0 ? percent : undefined);
      return;
    }
    if (state === 'failed') {
      notify(failure ?? 'voice.download.network');
      return;
    }
    state = 'downloading';
    failure = undefined;
    percent = 0;
    notify('voice.models.downloading', 0);
    let error: string | undefined;
    const progress = (p: DownloadProgress) => {
      if (p.error) { error = p.error; return; }
      if (p.done || !p.total) return;
      const next = Math.min(100, Math.floor((p.received / p.total) * 100));
      if (next === percent) return;
      percent = next;
      notify('voice.models.downloading', next);
    };
    void start(progress).then(() => {
      percent = -1;
      if (error) {
        state = 'failed';
        failure = error;
        notify(error);
      } else {
        state = 'idle';
        notify('voice.models.ready');
      }
    }, () => {
      state = 'failed';
      percent = -1;
      failure = 'voice.download.network';
      notify(failure);
    });
  }

  return {
    missing,
    retry() { if (state === 'failed') state = 'idle'; },
  };
}
