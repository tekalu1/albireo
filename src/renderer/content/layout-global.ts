// 窓の置き場所（layout.ts）を、画面の JS（content-app.js）から Albireo.cw.layout で使えるようにする。
import { layout } from './layout';

const w = window as unknown as { Albireo: { cw?: Record<string, unknown> } };
w.Albireo.cw = w.Albireo.cw || {};
w.Albireo.cw.layout = layout;
