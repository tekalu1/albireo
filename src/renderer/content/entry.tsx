// コンテンツの窓。持ち主：単位 E。モックの最終版（mockups/content/）の写しを、本物の道具の合図で動かす。
// import の順が大事：土台 → 辞書 → 窓の部品 → 置き場所 → 画面（ES modules は書いた順に評価される）
import '../foundation';
import './tokens.content.css';
import './content.css';
import './window.css';
import './i18n.content.js';
import './cw-wins.js';
import './cw-annot.js';
import './layout-global';
import './content-app.js';
