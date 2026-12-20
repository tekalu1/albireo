// HTML のタブの中に AI の印を描く受け手を、配る HTML に入れる。持ち主：単位 E。
// 受け手（html-marks-client.mjs）・形（@shared/content-marks）・置き場所（@shared/content-anchor.mjs）は、関数の文字のまま入れる。
// 印そのもの（と送る先）は、ページ（AiLayer.tsx）が postMessage で届ける（albireo:ai-marks）。受け手は用意ができたら albireo:ai-ready を返す。
import { markGeometry } from '@shared/content-marks';
import { findAnchor, positionTags } from '@shared/content-anchor.mjs';
import { htmlMarksClient } from './html-marks-client.mjs';
import { MARK_HEX } from './marks';

/** 受け手の <script>（HTML の CSP は script-src 'unsafe-inline' なので、中に書いたものは動く） */
export function htmlMarksScript(appOrigin: string): string {
  const src = `(${htmlMarksClient.toString()})(${JSON.stringify(appOrigin)}, ${markGeometry.toString()}, ${findAnchor.toString()}, ${positionTags.toString()}, ${JSON.stringify(MARK_HEX)});`;
  // 文字の中の </script> で <script> が途中で閉じないように
  return `<script data-albireo-ai>${src.replace(/<\/(script)/gi, '<\\/$1')}</script>`;
}

/** HTML の </body> の前（無ければ末尾）に受け手を入れる。<!doctype> より前には入れない（互換モードにしない） */
export function withMarksScript(html: string, appOrigin: string): string {
  const script = htmlMarksScript(appOrigin);
  const at = html.search(/<\/body\s*>(?![\s\S]*<\/body\s*>)/i);
  return at >= 0 ? `${html.slice(0, at)}${script}${html.slice(at)}` : `${html}${script}`;
}
