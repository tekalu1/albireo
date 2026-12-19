import { webFrameMain, type WebContents } from 'electron';

export const externalPage = 'プレビューでは外部ページを表示できません。専用ブラウザーで agent-browser open <URL> を使ってください。';

const pending = new Map<string, (reason: string) => void>();

export function reportLoad(id: string, reason: string) {
  pending.get(id)?.(reason === 'ERR_BLOCKED_BY_CSP' ? reason + '。' + externalPage : reason);
}

/** 同じ窓の別のタブの失敗を拾わない。HTML の中のフレームからも親をたどる。 */
export function waitForLoad(contents: WebContents, id: string, url: string, watchClose: (closed: () => void) => () => void) {
  return new Promise<string>(resolve => {
    function finish(reason: string) {
      pending.delete(id);
      unwatch();
      contents.off('did-fail-load', failed);
      contents.off('render-process-gone', gone);
      contents.off('destroyed', closed);
      resolve(reason);
    }
    function failed(_: Electron.Event, code: number, description: string, target: string, main: boolean, process: number, routing: number) {
      if (!main && target !== url) {
        let frame = webFrameMain.fromId(process, routing);
        while (frame && frame.url !== url) frame = frame.parent ?? undefined;
        if (!frame) return;
      }
      const hint = description === 'ERR_BLOCKED_BY_CSP' ? externalPage : '';
      finish((description || String(code)) + '。' + hint);
    }
    const closed = () => finish('読み込み中にタブが閉じられました。');
    const gone = () => finish('プレビューの描画プロセスが終了しました。');
    const unwatch = watchClose(closed);
    pending.set(id, finish);
    contents.on('did-fail-load', failed);
    contents.on('render-process-gone', gone);
    contents.on('destroyed', closed);
  });
}
