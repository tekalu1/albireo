// Pleiad のプレビューの窓・ページと主の窓を配る origin（src/main/content/pleiad-host.ts が配る。窓の読み込み pages.ts も使う）。
// Pleiad の写しは origin を event.origin === location.origin と http(s) の origin で確かめるので、http の origin にする。
// dev は Vite のサーバー、build は *.localhost（安全な文脈になる。ポートは開かず、既定の session の http を受けて答える）。
const dev = process.env['ELECTRON_RENDERER_URL'];
export const APP_ORIGIN = dev ? new URL(dev).origin : 'http://albireo.localhost';
/** プレビューの中の HTML を置く別の origin（Pleiad の html-key と同じく、画面の origin から切り離す） */
export const HTML_ORIGIN = 'http://albireo-html.localhost';
