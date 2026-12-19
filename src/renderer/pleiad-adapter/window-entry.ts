// プレビューの OS の窓の入口。Pleiad の web/preview-window.html・web/preview-window.mjs に当たる
// （Pleiad はサーバーが束ねた generated/preview-window.mjs を読む。Albireo は Vite がここから束ねる）。
import '../../pleiad/web/tokens.css';
import '../../pleiad/web/preview-window.css';
import { PAGE_PREFIX } from './scope';

// Pleiad は起動時と各タブへの環境通知時にこの値を読む。古い設定もここで置き換える。
try { localStorage.setItem('pleiad-theme', 'dark'); } catch { /* 保存できないときも Electron の配色はダーク */ }
const env = await fetch(`${PAGE_PREFIX}api/env`, { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})) as { lang?: string };
if (env.lang) document.documentElement.lang = env.lang;
const { mountPreviewWindow } = await import('../../pleiad/web/ui/data/preview-window-mount.mjs');

class PreviewWindowHost extends HTMLElement {
  connectedCallback() { mountPreviewWindow(this); }
}
customElements.define('pleiad-preview-window', PreviewWindowHost);
