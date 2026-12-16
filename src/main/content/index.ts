// コンテンツの窓（AI が出して説明する。複数・AI が閉じる・固定したものは閉じない・線とコメントを AI に渡す）。持ち主：単位 E。
// 道具 content_open / content_close / content_list は registerTool で登録する（@shared/content の CONTENT_TOOLS）。
import type { ContentWindowState } from '@shared/content';
import { handle } from '../ipc/handle';

const windows = new Map<string, ContentWindowState>();

export function registerContent(): void {
  handle('content:list', () => [...windows.values()]);
  handle('content:get', ({ id }) => windows.get(id) ?? null);
  handle('content:pin', ({ id, pinned }) => { const w = windows.get(id); if (w) w.pinned = pinned; });
  handle('content:close', ({ id }) => { windows.delete(id); /* TODO(E): 窓を閉じる */ });
  handle('content:sendAnnotation', () => { /* TODO(E): agent:send に添えて送る */ });
}
