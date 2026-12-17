// プレビューの OS の窓の入口。Pleiad の web/preview-window.html・web/preview-window.mjs に当たる
// （Pleiad はサーバーが束ねた generated/preview-window.mjs を読む。Albireo は Vite がここから束ねる）。
// 言語と色は Pleiad の設定の代わりに Albireo の設定を入れる: 窓は言語を <html lang> から、色を localStorage の pleiad-theme から読む。
import '../../pleiad/web/tokens.css';
import '../../pleiad/web/preview-window.css';
import { PAGE_PREFIX } from './scope';

const env = await fetch(`${PAGE_PREFIX}api/env`, { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})) as { lang?: string; theme?: string };
if (env.lang) document.documentElement.lang = env.lang;
try { localStorage.setItem('pleiad-theme', env.theme ?? 'auto'); } catch { /* 読めなければ OS の色 */ }
const { mountPreviewWindow } = await import('../../pleiad/web/ui/data/preview-window-mount.mjs');

class PreviewWindowHost extends HTMLElement {
  connectedCallback() { mountPreviewWindow(this); }
}
customElements.define('pleiad-preview-window', PreviewWindowHost);
