// Albireo: Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0）の core/i18n.mjs の代わり。
// Pleiad は i18next で web/locales/*/agent.json を読む。Albireo は写した部品が使う文言（../locales/*.json）だけを埋め込み、
// {{name}} の差し込みと、count による _one / _other の選び分けだけを行う（i18next の既定の書き方と同じ）。
import ja from '../locales/ja.json';
import en from '../locales/en.json';

export const LOCALES = ['ja', 'en'];
export const FALLBACK = 'en';
const RESOURCES = { ja, en };

const lookup = (tree, key) => key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), tree);

function plural(tree, key, params) {
  const count = params?.count;
  if (typeof count === 'number') {
    const rule = new Intl.PluralRules(tree === RESOURCES.ja ? 'ja' : 'en').select(count);
    for (const suffix of [rule, 'other']) {
      const hit = lookup(tree, `${key}_${suffix}`);
      if (typeof hit === 'string') return hit;
    }
  }
  return lookup(tree, key);
}

/** 名前空間（agent・desktop）の文言。見つからなければ英語、それも無ければ鍵をそのまま返す（i18next と同じ） */
export function translate(ns, locale, key, params) {
  const pick = lng => plural(RESOURCES[lng]?.[ns], key, params);
  let text = pick(LOCALES.includes(locale) ? locale : FALLBACK);
  if (typeof text !== 'string') text = pick(FALLBACK);
  if (typeof text !== 'string') return key;
  return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, name) => {
    const value = params?.[name];
    return value === undefined || value === null ? '' : String(value);
  });
}

export const agentLocaleOf = value => (LOCALES.includes(value) ? value : null);

/** サーバー側の文言（写した context-scan / context-settings が使う。Albireo のサーバー側の既定は日本語） */
export function t(key, params) {
  return translate('server', 'ja', key, params);
}

/** エージェントへ渡す文（名前空間 agent） */
export function agentT(locale, key, params) {
  return translate('agent', locale, key, params);
}
