// 設定（明暗・言葉・音・キャラの見た目の色と名前）を、窓を開いたときと変わったときの両方で当てる。
// どの窓でも同じ当て方にするための共通の口（メインの画面・コンテンツの窓・PC 操作の重ね窓が使う）。
// - 明暗：'system' は OS の明暗に付いていく。窓を開いたときの ?theme= は最初の 1 回だけ優先し、変わったら設定に従う
// - 言葉：?lang= も同じ
// - 見た目の色：body の data-look（tokens.looks.css の 3 色）。キャラは onLook で refreshTheme() する
// - 名前：辞書の「Albireo」を、人が付けた名前に置き換える（星のラベル・入力欄の案内・パネルの見出しなど）
import type { Settings } from '@shared/settings';
import { Albireo } from './index';

type Opts = {
  /** 当てた後に呼ぶ（first は窓を開いたときの 1 回目） */
  onApply?: (s: Settings, first: boolean) => void;
  /** 見た目の色が変わったとき（キャラの refreshTheme など） */
  onLook?: (look: string) => void;
};

const BASE_NAME = 'Albireo';

export function liveSettings(o: Opts = {}): () => void {
  const A = Albireo(), ui = A.ui, i18n = A.i18n;
  const bridge = window.albireo;
  const params = new URLSearchParams(location.search);
  const mq = matchMedia('(prefers-color-scheme: light)');
  let theme: Settings['theme'] | null = null;
  let first = true;
  let name = BASE_NAME;
  // 名前を差し込む前の辞書（「Albireo」を含む言葉だけ）を覚えておく
  const dict = (i18n as unknown as { dict: Record<string, Record<string, string>> }).dict;
  const base: Record<string, Record<string, string>> = {};
  for (const l of Object.keys(dict)) {
    base[l] = {};
    for (const [k, v] of Object.entries(dict[l])) if (v.includes(BASE_NAME)) base[l][k] = v;
  }

  const applyTheme = () => {
    const p = first ? params.get('theme') : null;
    const v = p === 'light' || p === 'dark' ? p : theme === 'system' ? (mq.matches ? 'light' : 'dark') : theme;
    if (v && document.documentElement.dataset.theme !== v) document.documentElement.dataset.theme = v;
  };
  const applyName = (n: string) => {
    const next = n.trim() || BASE_NAME;
    if (next === name) return;
    name = next;
    const more: Record<string, Record<string, string>> = {};
    for (const l of Object.keys(base)) {
      more[l] = {};
      // 後から足された言葉（各窓の i18n.add）も拾う
      for (const [k, v] of Object.entries(dict[l] ?? {})) if (!(k in base[l]) && v.includes(BASE_NAME)) base[l][k] = v;
      for (const [k, v] of Object.entries(base[l])) more[l][k] = v.split(BASE_NAME).join(name);
    }
    i18n.add(more);
    i18n.apply();
  };

  function apply(s: Settings) {
    if (!s) return;
    if (typeof s.sound === 'boolean') ui.setSound(s.sound);
    const pl = first ? params.get('lang') : null;
    const lang = pl === 'ja' || pl === 'en' ? pl : s.lang;
    if (lang && lang !== i18n.lang) i18n.setLang(lang);
    if (s.theme) { theme = s.theme; applyTheme(); }
    const ch = s.character;
    if (ch?.look && document.body.dataset.look !== ch.look) {
      document.body.dataset.look = ch.look;
      o.onLook?.(ch.look);
    }
    if (ch) applyName(ch.name ?? '');
    o.onApply?.(s, first);
    first = false;
  }

  mq.addEventListener('change', applyTheme);
  const off = bridge.on('settings:changed', apply);
  bridge.invoke('settings:get', undefined).then(apply).catch(() => undefined);
  return () => { off(); mq.removeEventListener('change', applyTheme); };
}
