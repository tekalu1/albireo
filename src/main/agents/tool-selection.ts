import type { ToolDef } from '@shared/tools';
import type { Turn } from './turn';

const contentGuide = 'Call a tool in this turn before speaking. Previous window IDs and results are stale. ' +
  'To show a window, call content_open again even if the request is repeated. To draw, call content_draw. ' +
  'Never claim an action you did not perform. Only report success after the tool confirms it. ';

// 道具は発話の言い回しで絞らない。どの道具を使うかはモデルが決める。
// 例外はコンテンツの窓が書き出した注釈画像だけで、送信元の窓に直接印を返せるよう機械的に決まる。
export function selectTools(tools: ToolDef[], _text: string, attachments?: string[]):
  Pick<Turn, 'tools' | 'firstTool'> & { guide: string } {
  const source = attachments?.[0]?.match(/(?:^|[/\\])albireo-content[/\\](c\d+)-\d+\.png$/)?.[1];
  if (source) return {
    tools: tools.filter(t => ['content_draw', 'content_list', 'content_open'].includes(t.name)),
    firstTool: 'content_draw',
    guide: contentGuide + 'The attachment is a flattened annotation from window ' + source + '. Inspect the attached image. ' +
      'The window ' + source + ' is open now. Window ids mentioned in earlier turns may be stale; use id "' + source + '" exactly. ' +
      'Always call content_draw once with that id and normalized coordinates to mark the target before replying, even for content suggestions. ' +
      'Begin your reply by saying where you drew the mark, then state the concrete proposed change. ' +
      'Do not open a replacement. Marks do not edit the source image or page. Never claim the original changed.',
  };
  return { tools, guide: '' };
}
