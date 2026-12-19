// template はスクリプトを実行せず、通信もしない。拒否された iframe にも load が届くので先に調べる。
export function embedsExternalPage(html: string) {
  const template = document.createElement('template');
  template.innerHTML = html;
  return Array.from(template.content.querySelectorAll('iframe[src]:not([srcdoc]), frame[src]'))
    .some(frame => /^\s*(?:https?:)?\/\//i.test(frame.getAttribute('src') ?? ''));
}

export function reportLoad(error?: unknown) {
  const path = new URLSearchParams(location.search).get('path') ?? '';
  void fetch('api/load-result?' + new URLSearchParams({ path, error: String(error ?? '') }));
}

// HTML は URL の取得時、画像は描画前に ready になる。実際の読み込みを待つ。
export function reportMedia(event: Event) {
  if (!(event.target instanceof Element) || !event.target.matches('iframe.html-preview, img.pv-img')) return;
  reportLoad(event.type === 'error' ? '画像または HTML を読み込めませんでした。' : undefined);
}
