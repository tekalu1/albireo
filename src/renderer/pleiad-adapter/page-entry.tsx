// プレビューの窓のタブの中のページの入口。Pleiad の web/pages/index.html・web/pages/app.mjs・web/ui/entry.tsx の mountReadOnlyPage に当たる
// （Pleiad はサーバーが束ねた generated/react.mjs を読む。Albireo は Vite がここから束ねる）。CSS は Pleiad の web/pages/index.html と同じものを読む。
import '../../pleiad/web/tokens.css';
import '../../pleiad/web/git.css';
import '../../pleiad/web/pages/pages.css';
import '../../pleiad/web/controls/base.css';
import '../../pleiad/web/pages/content.css';
import '../../pleiad/web/ui/read-only-pages/page.css';
import { createRoot } from 'react-dom/client';
import { reportLoad, reportMedia } from './load';

document.addEventListener('load', reportMedia, true);
document.addEventListener('error', reportMedia, true);

const root = document.getElementById('content')!;
if (parent !== window) parent.postMessage({ type: 'pleiad:page-state', state: 'loading' }, location.origin);
try {
  const [{ ContentPage }, { installPageDownloads }] = await Promise.all([import('./ContentPage'), import('../../pleiad/web/pages/media.mjs')]);
  installPageDownloads();
  createRoot(root).render(<ContentPage container={root} />);
} catch (error) {
  reportLoad(error);
  const { text, reportPageState } = await import('../../pleiad/web/pages/bridge.mjs');
  root.textContent = text('errors.read-failed');
  root.setAttribute('role', 'alert');
  root.setAttribute('aria-busy', 'false');
  reportPageState('failed');
  console.error(error);
}
