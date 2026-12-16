import type { ToolDef } from '@shared/tools';

// コンテンツの窓が書き出した注釈画像だけ、送信元の窓に直接印を返せる。
export function selectTools(tools: ToolDef[], text: string, attachments?: string[]) {
  const source = attachments?.[0]?.match(/(?:^|[/\\])albireo-content[/\\](c\d+)-\d+\.png$/)?.[1];
  if (source) return {
    tools: tools.filter(t => t.name === 'content_draw'),
    guide: 'The attachment is a flattened annotation from window ' + source + '. Inspect the attached image. ' +
      'The window ' + source + ' is open now. Window ids mentioned in earlier turns may be stale; use id "' + source + '" exactly. ' +
      'For a requested design change, use content_draw once with that id and normalized coordinates to mark the target. ' +
      'State the concrete proposed change in your reply. Marks do not edit the source image or page. Never claim the original changed.',
  };

  // 明示された操作先で絞る。複合依頼や短い続きの依頼で、必要な道具を消さない。
  const url = /https?:\/\/|www\.|\b[\w-]+\.(?:com|org|net|jp|io|dev|edu|gov|co|ai)\b/i.test(text);
  const web = url || /ブラウザ|ウェブ|サイト|ネットで検索|browser_|\b(?:browser|web|website|url)\b/i.test(text);
  const content = /content_|(?:画像|コンテンツ|表|説明|文書)の窓|窓に(?:表|画像|印)|\b(?:content|image) window\b/i.test(text);
  const desktop = /computer_|デスクトップ|メモ帳|アプリ|パソコン|\b(?:desktop|notepad|excel|word|app|pc)\b/i.test(text);
  if (!web && !content) return { tools, guide: '' };
  const headingsOnly = url && /見出し(?:だけ|のみ)|\bonly (?:the )?headings?\b|\bheadings? only\b/i.test(text)
    && !content && !desktop && !/クリック|押し|入力|検索|表示して|click|fill|search|show/i.test(text);
  return {
    tools: tools.filter(t => (web && (headingsOnly ? t.name === 'browser_open' : t.name.startsWith('browser_'))) ||
      (content && t.name.startsWith('content_')) || (desktop && t.name.startsWith('computer_'))),
    guide: web ? 'Use browser tools first for web tasks. Open a domain with browser_open (https:// by default). ' +
      'When asked for headings, use them directly. An empty array is a valid result: say there are no headings, ' +
      'and if a title is provided identify it as the page title. Do not retry or take another snapshot to check headings. ' +
      'Only use browser_show if asked to show the browser.' : '',
  };
}
