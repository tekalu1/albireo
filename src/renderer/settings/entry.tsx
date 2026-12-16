// 設定。持ち主：単位 F。モックの最終版（mockups/settings/）に合わせて作る。
import '../foundation';
import { createRoot } from 'react-dom/client';
import { Albireo } from '../foundation';

function App() {
  return <main className="g-page"><h1 data-i18n="app.name" /></main>;
}

createRoot(document.getElementById('root')!).render(<App />);
queueMicrotask(() => Albireo().ui.mount());
