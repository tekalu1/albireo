// Electron の Web Audio にあり、現在の TypeScript の DOM 定義にはまだ無い。
declare global {
  interface AudioContext {
    setSinkId?(id: string): Promise<void>;
  }
}

// 連続で選び直しても先の切り替えが後の選択を上書きしないようにする。
export function speakerSelector(audio: Pick<AudioContext, 'setSinkId'>) {
  let selected = '';
  let pending = Promise.resolve();
  return (id = '') => {
    pending = pending.catch(() => {}).then(async () => {
      if (id === selected) return;
      if (!audio.setSinkId) throw new Error('voice.speaker.unavailable');
      await audio.setSinkId(id);
      selected = id;
    });
    return pending;
  };
}
