export const externalPage = 'プレビューでは外部ページを表示できません。シェルで agent-browser open <URL> を実行し、専用ブラウザーで開いてください。';

/** 外部ページへの案内用。実際の読み込み制限は HTML の CSP が受け持つ。 */
export function embedsExternalPage(html: string): boolean {
  // コメントやスクリプト、スタイルに書かれたタグの例は読み飛ばす。
  const tags = /<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<(iframe|frame)(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  for (const [, , tag, attributes] of html.matchAll(tags)) {
    if (!tag || !attributes) continue;
    let external = false;
    for (const [, name, double, single, bare] of attributes.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      if (name?.toLowerCase() === 'srcdoc' && tag.toLowerCase() === 'iframe') { external = false; break; }
      if (name?.toLowerCase() === 'src') external = /^\s*(?:https?:)?\/\//i.test(double ?? single ?? bare ?? '');
    }
    if (external) return true;
  }
  return false;
}
