import type { DownloadProgress } from '@shared/onboarding';

type Start = (onProgress: (p: DownloadProgress) => void) => Promise<void>;
type Notify = (key: string, percent?: number) => void;
type Unavailable = 'voice.stt.unavailable' | 'voice.tts.unavailable';

export const isModelMissing = (error: unknown, key: string) => error instanceof Error && error.message === key;

export function createVoiceRecovery(start: Start, notify: Notify) {
  let state: 'idle' | 'downloading' | 'failed' | 'done' = 'idle';
  let failure: string | undefined;
  let percent = -1;

  function missing(unavailable: Unavailable) {
    if (state === 'downloading') {
      notify('voice.models.downloading', percent >= 0 ? percent : undefined);
      return;
    }
    if (state === 'failed') {
      notify(failure ?? 'voice.download.network');
      return;
    }
    if (state === 'done') {
      notify(unavailable);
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
        state = 'done';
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
    retry() { if (state === 'failed' || state === 'done') state = 'idle'; },
  };
}
